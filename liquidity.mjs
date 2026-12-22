import {rpc,SPL,TOKEN_2022} from './solana.mjs';

// PumpSwap Pool layout and lp_supply accounting:
// https://github.com/pump-fun/pump-public-docs/blob/main/docs/PUMP_SWAP_README.md
// https://github.com/pump-fun/pump-public-docs/blob/main/idl/pump_amm.json
export const PUMP_AMM='pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const SOL='So11111111111111111111111111111111111111112';
const discriminator=Buffer.from([241,154,109,4,17,177,109,188]);
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const amount=s=>typeof s==='string' && /^\d{1,20}$/.test(s) && BigInt(s)<(1n<<64n);
export const lpLimits=Object.freeze({unburnedPct:20,withdrawPct:20,minSol:0.1});

function address(bytes) {
  let n=bytes.readBigUInt64BE(0);
  for (let i=8;i<32;i+=8) n=n*2n**64n+bytes.readBigUInt64BE(i);
  let result='';
  for (;n;n/=58n) result=alphabet[Number(n%58n)]+result;
  for (const byte of bytes) {
    if (byte) break;
    result='1'+result;
  }
  return result;
}

function decode(account,pool) {
  if (account?.owner!==PUMP_AMM || account.executable!==false ||
      account.data?.[1]!=='base64' || typeof account.data[0]!=='string') return;
  const data=Buffer.from(account.data[0],'base64');
  if (data.length<211 || !data.subarray(0,8).equals(discriminator)) return;
  const key=i=>address(data.subarray(i,i+32));
  // Indexers may display TOKEN/SOL even when SOL is the on-chain base.
  const base=key(43),quote=key(75);
  const vault=base===SOL && quote===pool.mint?key(139):base===pool.mint && quote===SOL?key(171):null;
  if (!vault) return;
  return {lpMint:key(107),vault,supply:data.readBigUInt64LE(203).toString()};
}

const unknown=reason=>({status:'UNKNOWN',reason});
export function classifyLP(supply,outstanding,reserve) {
  if (!amount(supply) || !amount(outstanding) || !amount(reserve) ||
      !BigInt(supply) || BigInt(outstanding)>BigInt(supply)) return unknown('Invalid LP supply');
  // Unburned LP includes any third-party lockers. It is an upper bound on
  // withdrawable liquidity, not evidence that a specific address controls it.
  const share=Number(outstanding)/Number(supply);
  const sol=Number(reserve)/1e9;
  const empty=sol<lpLimits.minSol;
  const exposed=BigInt(outstanding)*100n>=BigInt(supply)*BigInt(lpLimits.unburnedPct);
  return {supply,outstanding,share,sol,empty,exposed,status:empty||exposed?'BLOCK':'OK',
    reason:empty?'PumpSwap reserve < '+lpLimits.minSol+' SOL':
      exposed?'Unburned LP ≥'+lpLimits.unburnedPct+'%':'Below LP limit'};
}

function readSnapshot(pool,keys,accounts,slot) {
  const [account,lp,vault]=accounts;
  const current=decode(account,pool);
  const token=lp?.data?.parsed, reserve=vault?.data?.parsed;
  if (!current || current.lpMint!==keys.lpMint || current.vault!==keys.vault ||
      lp?.owner!==TOKEN_2022 || lp.executable!==false || token?.type!=='mint' ||
      token.info?.isInitialized!==true || token.info.mintAuthority!==pool.id || token.info.decimals!==9 ||
      vault?.owner!==SPL || vault.executable!==false || reserve?.type!=='account' ||
      reserve.info?.owner!==pool.id || reserve.info.mint!==SOL || reserve.info.state!=='initialized' ||
      reserve.info.tokenAmount?.decimals!==9) return unknown('Invalid PumpSwap accounts');
  return {...classifyLP(current.supply,token.info.supply,reserve.info.tokenAmount.amount),
    lpMint:current.lpMint,slot};
}

// First identify the program by pool address, even for an incorrect DEX label.
// Then re-read each pool together with its LP mint and WSOL vault at one slot.
export async function inspectLiquidity(pools,request=rpc) {
  const out=new Map();
  const set=(p,result)=>out.set(p.id,{id:p.id,mint:p.mint,...result});
  const read=async(keys,options)=>{
    const {value,context}=await request('getMultipleAccounts',[keys,{commitment:'confirmed',...options}]);
    if (value.length!==keys.length || !Number.isSafeInteger(context?.slot) ||
        context.slot<(options.minContextSlot??0)) throw Error('Incomplete LP snapshot');
    return {value,slot:context.slot};
  };
  for (let i=0;i<pools.length;i+=100) {
    const group=pools.slice(i,i+100);
    group.forEach(p=>set(p,unknown('LP RPC unavailable')));
    let first;
    try {
      first=await read(group.map(p=>p.id),{encoding:'base64',dataSlice:{offset:0,length:211}});
    } catch { continue }
    const pump=[];
    for (const [j,p] of group.entries()) {
      const account=first.value[j];
      if (!account?.owner || account.executable!==false) {
        set(p,unknown('Missing pool account'));
      } else if (account.owner!==PUMP_AMM) {
        set(p,/pump.*swap|pump.*amm/i.test(p.dex)?unknown('Pool program mismatch'):
          {status:'NA',reason:'Outside PumpSwap',program:account.owner});
      } else {
        const keys=decode(account,p);
        if (!keys) set(p,unknown('Invalid PumpSwap pool'));
        else pump.push({p,keys});
      }
    }
    for (let j=0;j<pump.length;j+=33) {
      const group=pump.slice(j,j+33);
      try {
        const keys=group.flatMap(({p,keys})=>[p.id,keys.lpMint,keys.vault]);
        const {value,slot}=await read(keys,{encoding:'jsonParsed',minContextSlot:first.slot});
        group.forEach(({p,keys},k)=>set(p,readSnapshot(p,keys,value.slice(3*k,3*k+3),slot)));
      } catch { /* Leave unavailable. No entry based on incomplete reads. */ }
    }
  }
  return out;
}

export function lpCheck(pool) {
  const lp=pool.lp;
  if (!lp || lp.id!==pool.id || lp.mint!==pool.mint) return unknown('Missing LP check');
  if (lp.status==='NA') return null;
  return lp;
}

// lp_supply falls on Withdraw, not on token sales or direct LP burns.
// Persist the high-water mark and latch alerts across missing quotes and restarts.
export function observeLP(previous,pool,now) {
  const lp=lpCheck(pool);
  if (!lp?.supply || !lp.lpMint || !Number.isSafeInteger(lp.slot) ||
      previous && (previous.lpMint!==lp.lpMint || previous.slot>=lp.slot)) return previous;
  const high=previous && BigInt(previous.high)>BigInt(lp.supply)?previous.high:lp.supply;
  const delta=BigInt(high)-BigInt(lp.supply);
  const drop=Number(delta)/Number(high);
  const withdrawn=delta*100n>=BigInt(high)*BigInt(lpLimits.withdrawPct);
  const alert=previous?.alert || (withdrawn?'LP withdrawal ≥'+lpLimits.withdrawPct+'%':
    lp.exposed?'Unburned LP ≥'+lpLimits.unburnedPct+'%':lp.empty?'Low SOL reserve':null);
  return {...lp,high,drop,alert,detected:previous?.detected || (alert?now:null)};
}

export function lpWait(guard,swap,pool) {
  if (!guard?.alert) return '';
  const lp=lpCheck(pool);
  if (!lp?.supply || lp.lpMint!==guard.lpMint || lp.slot!==guard.slot) return 'Awaiting LP check';
  if (guard.empty) return 'PumpSwap reserve depleted';
  if (!swap || swap.at<=guard.detected) return 'LP alert · awaiting swap';
  return '';
}

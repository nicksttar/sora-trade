// Read-only Solana RPC. No wallet access, signed payloads or transaction submission.
export const SPL = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const isAddress = value => typeof value==='string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
const amount = str=>typeof str==='string' && /^\d{1,20}$/.test(str) && BigInt(str)<=18446744073709551615n;
const rpcCooldown = new Map();
const endpoint=process.env.NOVA_SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

export async function rpc(method,params) {
  if (Date.now()<(rpcCooldown.get(method)||0)) throw Error('RPC rate limit');
  if (new URL(endpoint).protocol!=='https:') throw Error('Expected HTTPS RPC');
  const response=await fetch(endpoint,{
    method:'POST', redirect:'error', signal:AbortSignal.timeout(5500),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})
  });
  const result=await response.json().catch(()=>null);
  if (response.status===429 || result?.error?.code===429) {
    const wait = method==='getTokenLargestAccounts' ? 900000 : 60000;
    const hint=response.headers.get('retry-after');
    const retry=Number(hint)>0 ? Date.now()+1000*Number(hint) : Date.parse(hint);
    rpcCooldown.set(method,Math.max(Date.now()+wait,retry || 0));
    throw Error('RPC rate limit');
  }
  if (!response.ok || result?.id!==1 || result.error ||
      !Number.isSafeInteger(result.result?.context?.slot) || !Array.isArray(result.result.value)) {
    throw Error('Invalid RPC result');
  }
  return result.result;
}

const unknown = reason=>({status:'UNKNOWN',reason});
function extensionIssue({extension:name,state}={}) {
  switch (name) {
    case 'metadataPointer':
    case 'tokenMetadata':
    case 'groupPointer':
    case 'groupMemberPointer':
    case 'tokenGroup':
    case 'tokenGroupMember':
      return null;
    case 'transferFeeConfig': {
      const rates=[state?.olderTransferFee,state?.newerTransferFee].map(f=>f?.transferFeeBasisPoints);
      if (!rates.every(r=>Number.isInteger(r) && r>=0 && r<=10000)) return unknown('Incomplete transfer fee');
      const max = Math.max(...rates);
      if (max>0) return {status:'BLOCK',reason:'Transfer fee up to '+max/100+'%'};
      if (state.transferFeeConfigAuthority!==null) return {status:'BLOCK',reason:'Mutable transfer fee'};
      return null;
    }
    case 'permanentDelegate': return {status:'BLOCK',reason:'Permanent delegate'};
    case 'nonTransferable': return {status:'BLOCK',reason:'Transfers disabled'};
    case 'transferHook': return {status:'BLOCK',reason:'Custom transfer hook'};
    case 'pausableConfig':
    case 'pausable': return {status:'BLOCK',reason:'Pausable transfers'};
    case 'defaultAccountState':
      if (state?.state==='initialized') return null;
      return state?.state==='frozen' ? {status:'BLOCK',reason:'Frozen by default'} : unknown('Default state unclear');
    default: return unknown('Unreviewed extension: '+String(name).slice(0,40));
  }
}

export function inspectMint(account) {
  if (!account) return unknown('Mint account unavailable');
  const {owner,data}=account;
  if (owner!==SPL && owner!==TOKEN_2022) return {status:'BLOCK',reason:'Unsupported program'};
  if (account.executable!==false || data?.parsed?.type!=='mint') return unknown('Not a parsed mint');
  const info=data.parsed.info;
  if (!info || info.isInitialized!==true || !amount(info.supply) ||
      !Number.isInteger(info.decimals) || info.decimals<0 || info.decimals>255 ||
      ![info.mintAuthority,info.freezeAuthority].every(a=>a===null || isAddress(a))) {
    return unknown('Incomplete mint fields');
  }
  const extensions=info.extensions ?? [];
  if (!Array.isArray(extensions) || extensions.some(e=>typeof e?.extension!=='string')) {
    return unknown('Invalid extension data');
  }
  if (owner===TOKEN_2022 && account.space>82 && !extensions.length) return unknown('Missing extensions');
  const issues=extensions.map(extensionIssue).filter(Boolean);
  if (info.mintAuthority) issues.unshift({status:'BLOCK',reason:'Minting enabled'});
  if (info.freezeAuthority) issues.unshift({status:'BLOCK',reason:'Freeze enabled'});
  if (BigInt(info.supply)===0n) issues.unshift({status:'BLOCK',reason:'Zero supply'});
  const primary=issues.find(i=>i.status==='BLOCK') || issues[0] || {status:'OK',reason:'Mint checks passed'};
  return {...primary,program:owner===SPL?'SPL Token':'Token-2022',owner,
    supply:info.supply,decimals:info.decimals,mintAuthority:info.mintAuthority,
    freezeAuthority:info.freezeAuthority,extensions:extensions.map(e=>e.extension),
    issues:issues.map(i=>i.reason)};
}

const config = {encoding:'jsonParsed',commitment:'confirmed'};
export async function inspectMints(pools, request=rpc) {
  const keys=[...new Set(pools.map(p=>p.mint))].filter(isAddress);
  const out=new Map();
  if (!keys.length) return out;
  try {
    const {value,context}=await request('getMultipleAccounts',[keys,config]);
    if (value.length!==keys.length) throw Error('Truncated response');
    keys.forEach((key,i)=>out.set(key,{...inspectMint(value[i]),slot:context.slot,mint:key}));
  } catch (e) {
    const msg=e.message==='RPC rate limit'?e.message:'Mint RPC unavailable';
    keys.forEach(key=>out.set(key,{mint:key,...unknown(msg)}));
  }
  return out;
}


// Native balance of each sender only, excluding token accounts and stakes elsewhere.
export async function inspectWallets(top, request=rpc) {
  const keys=top.map(w=>w.address);
  if (!keys.length || keys.some(k=>!isAddress(k))) return unknown('No senders');
  try {
    const {value,context}=await request('getMultipleAccounts',[keys,{
      encoding:'base64',commitment:'confirmed',dataSlice:{offset:0,length:0}
    }]);
    if (value.length!==keys.length) return unknown('Incomplete balances');
    const balances={};
    for (const [i,a] of value.entries()) {
      if (!a || !Number.isSafeInteger(a.lamports) || a.lamports<0) continue;
      balances[keys[i]]=a.lamports/1e9;
    }
    return {status:'OK',slot:context.slot,balances};
  } catch (e) {
    return unknown(e.message==='RPC rate limit'?e.message:'Balance RPC unavailable');
  }
}

// Token accounts may belong to a vault, exchange or the same owner. Informational only.
export async function inspectHolders(contract, request=rpc) {
  if (!isAddress(contract?.mint) || !amount(contract.supply) || BigInt(contract.supply)===0n) {
    return unknown('No supply data');
  }
  try {
    const {value,context}=await request('getTokenLargestAccounts',[
      contract.mint,{commitment:'confirmed'}
    ]);
    if (!value.length || value.length>20 || new Set(value.map(a=>a.address)).size!==value.length ||
        value.some(a=>!isAddress(a.address) || !amount(a.amount) || a.decimals!==contract.decimals)) {
      return unknown('Incomplete token accounts');
    }
    const supply=BigInt(contract.supply);
    if (value.reduce((sum,a)=>sum+BigInt(a.amount),0n)>supply) return unknown('Inconsistent supply');
    const accounts=value.map(a=>({address:a.address,share:Number(a.amount)/Number(supply)}))
      .sort((a,b)=>b.share-a.share);
    return {status:'OK',slot:context.slot,top1:accounts[0].share,
      top10:accounts.slice(0,10).reduce((sum,a)=>sum+a.share,0),accounts};
  } catch (e) {
    return unknown(e.message==='RPC rate limit'?e.message:'Account RPC unavailable');
  }
}

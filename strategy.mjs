export const strategyConfig = Object.freeze({
  shadowMode: true,
  mismatch: Object.freeze({ soft: .03, hard: .15 }),
  contours: Object.freeze({
    EARLY_SNIPE_LITE: Object.freeze({
      minAge: 1, maxAge: 15, minMomentum: 0, maxMomentum: 60, maxFlagged: 0, minBuyShare: .65,
      minLargeBuyers: 2, slotMultiplier: .5
    }),
    MOMENTUM_CONT: Object.freeze({
      minAge: 3, maxAge: 1440, minMomentum: 0, maxFlagged: .15, maxMomentum: 45, minBuyShare: .55,
      minPulseScore: 2, slotMultiplier: 1
    })
  }),
  pulse: Object.freeze({
    shortWindowSeconds: 15, adaptiveBuyShare: .70, adaptiveNewBuyerShare: .50,
    acceleration: 1.5
  }),
  breakout: Object.freeze({ minPriorSwaps: 5, minVolumeMultiple: 1.5 }),
  exits: Object.freeze({
    startStop: Object.freeze({ EARLY_SNIPE_LITE: .12, MOMENTUM_CONT: .08 }),
    deriskAt: 1.8, tailAt: 2.2, tailBase: 4, deriskStop: 0,
    tailTrail: .25, moonbagTrail: .30, reserveDrop: .20
  })
});

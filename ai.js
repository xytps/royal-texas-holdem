(function (global) {
  'use strict';

  const Evaluator = (global.TexasHoldem && global.TexasHoldem.Evaluator) ||
    (typeof require !== 'undefined' ? require('./evaluator.js') : null);

  const PERSONALITIES = {
    tag: {
      id: 'tag',
      nameJa: 'タイト・アグレッシブ',
      shortJa: 'TAG',
      descJa: '厳選した強い手で積極的にベット・レイズするバランス型。',
      vpip: 0.28,
      aggression: 0.72,
      bluffFreq: 0.14,
      callLoose: 0.15,
    },
    lag: {
      id: 'lag',
      nameJa: 'ルーズ・アグレッシブ',
      shortJa: 'LAG',
      descJa: '広いハンドで参加し、ブラフやプレッシャーを多用する攻撃型。',
      vpip: 0.50,
      aggression: 0.82,
      bluffFreq: 0.28,
      callLoose: 0.30,
    },
    calling: {
      id: 'calling',
      nameJa: 'ルース・パッシブ',
      shortJa: 'CALL',
      descJa: '多くのハンドでコールして粘るが、自分からのレイズは少なめ。',
      vpip: 0.58,
      aggression: 0.28,
      bluffFreq: 0.06,
      callLoose: 0.52,
    },
    nit: {
      id: 'nit',
      nameJa: '保守的（タイト）',
      shortJa: 'NIT',
      descJa: '非常に強い手以外はすぐ降りる慎重派。',
      vpip: 0.18,
      aggression: 0.48,
      bluffFreq: 0.04,
      callLoose: 0.06,
    },
  };

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function roundChip(amount, step) {
    const unit = Math.max(1, step || 5);
    return Math.round(amount / unit) * unit;
  }

  function chooseAction(engineState, player, legal) {
    const profile = PERSONALITIES[player.personality] || PERSONALITIES.tag;
    const rand = Math.random();
    const bb = engineState.config.bigBlind || 20;
    const pot = Math.max(bb, legal.totalPot);
    const potOdds = legal.toCall > 0 ? legal.toCall / (pot + legal.toCall) : 0;

    let strength = 0.3;
    let hasDraw = false;

    if (engineState.board.length < 3) {
      const pre = Evaluator.evaluatePreflop(player.holeCards);
      strength = pre.strengthPercent / 100;
      // Slight position boost for dealer/late position
      if (player.seatIndex === engineState.dealerIndex) {
        strength += 0.05;
      }
    } else {
      const analysis = Evaluator.analyzePlayerHand(player.holeCards, engineState.board);
      strength = analysis ? analysis.strengthPercent / 100 : 0.25;
      hasDraw = Boolean(analysis && analysis.draws && analysis.draws.length > 0);
    }

    // Add slight human-like noise
    const perceivedStrength = clamp(strength + (Math.random() - 0.5) * 0.12, 0, 1);

    // Thresholds shaped by personality
    const preflopPlayGate = engineState.board.length < 3
      ? clamp(0.62 - profile.vpip * 0.65, 0.20, 0.60)
      : 0.28;

    // Facing no bet (can check or bet)
    if (legal.canCheck) {
      if (!legal.canBetOrRaise) {
        return { type: 'check' };
      }

      const wantValueBet = perceivedStrength >= (engineState.board.length < 3 ? 0.58 : 0.52);
      const wantBluff = (hasDraw && rand < profile.aggression * 0.45) || (rand < profile.bluffFreq);

      if (wantValueBet && rand < profile.aggression + 0.18) {
        const sizeFactor = perceivedStrength > 0.80 ? 0.75 : 0.55;
        let target = legal.isBet
          ? Math.max(legal.minRaiseTo, roundChip(pot * sizeFactor, Math.max(5, Math.floor(bb / 2))))
          : Math.max(legal.minRaiseTo, roundChip(legal.currentBet + pot * 0.6, bb));

        if (engineState.board.length < 3) {
          target = Math.max(legal.minRaiseTo, bb * 3);
        }
        if (target >= legal.maxRaiseTo * 0.82) {
          return { type: 'allin', amount: legal.maxRaiseTo };
        }
        return { type: legal.isBet ? 'bet' : 'raise', amount: clamp(target, legal.minRaiseTo, legal.maxRaiseTo) };
      }

      if (wantBluff) {
        const bluffTarget = Math.max(legal.minRaiseTo, roundChip(pot * 0.5, Math.max(5, Math.floor(bb / 2))));
        if (bluffTarget < legal.maxRaiseTo * 0.65) {
          return { type: legal.isBet ? 'bet' : 'raise', amount: clamp(bluffTarget, legal.minRaiseTo, legal.maxRaiseTo) };
        }
      }

      return { type: 'check' };
    }

    // Facing a bet (toCall > 0)
    const effectiveThreshold = Math.max(
      preflopPlayGate,
      potOdds + 0.16 - profile.callLoose * 0.24 - (hasDraw ? 0.12 : 0)
    );

    // Raise for value or semi-bluff
    if (legal.canBetOrRaise) {
      const raiseGate = engineState.board.length < 3 ? 0.74 : 0.70;
      const shouldValueRaise = perceivedStrength >= raiseGate && rand < profile.aggression;
      const shouldSemiBluffRaise = hasDraw && rand < profile.bluffFreq * 0.65;

      if (shouldValueRaise || shouldSemiBluffRaise) {
        let raiseTo = Math.max(
          legal.minRaiseTo,
          roundChip(legal.currentBet * 2.4 + pot * 0.35, Math.max(5, Math.floor(bb / 2)))
        );
        if (raiseTo >= legal.maxRaiseTo * 0.80 || (perceivedStrength > 0.88 && legal.playerStack <= pot * 1.4)) {
          return { type: 'allin', amount: legal.maxRaiseTo };
        }
        return { type: 'raise', amount: clamp(raiseTo, legal.minRaiseTo, legal.maxRaiseTo) };
      }
    }

    // Call if strong enough or cheap enough
    const stackCommitRatio = legal.callAmount / Math.max(1, legal.playerStack);
    const bigBetPenalty = stackCommitRatio > 0.55 && perceivedStrength < 0.65 ? 0.15 : 0;

    if (perceivedStrength - bigBetPenalty >= effectiveThreshold) {
      return { type: 'call' };
    }

    // Cheap BB defend or small call
    if (legal.callAmount <= bb && perceivedStrength >= 0.26 && rand < (0.45 + profile.callLoose * 0.4)) {
      return { type: 'call' };
    }

    return { type: 'fold' };
  }

  const CpuAI = {
    PERSONALITIES: PERSONALITIES,
    chooseAction: chooseAction,
  };

  global.TexasHoldem = global.TexasHoldem || {};
  global.TexasHoldem.CpuAI = CpuAI;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CpuAI;
  }
})(typeof window !== 'undefined' ? window : globalThis);

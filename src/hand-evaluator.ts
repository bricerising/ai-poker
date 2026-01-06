const RANK_ORDER: Record<string, number> = {
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  "8": 8,
  "9": 9,
  "T": 10,
  "J": 11,
  "Q": 12,
  "K": 13,
  "A": 14,
};

const HAND_NAMES = [
  "No Pair",
  "One Pair",
  "Two Pair",
  "Three of a Kind",
  "Straight",
  "Flush",
  "Full House",
  "Four of a Kind",
  "Straight Flush",
];

export type HandRank = {
  category: number;
  ranks: number[];
  name: string;
};

type Card = { rank: number; suit: string };

export function evaluateBestHand(cards: string[]): HandRank {
  if (cards.length < 5) {
    throw new Error("At least five cards are required to evaluate a hand.");
  }
  const parsed = cards.map(parseCard);
  let best: HandRank | null = null;
  const count = parsed.length;
  for (let i = 0; i < count - 4; i += 1) {
    for (let j = i + 1; j < count - 3; j += 1) {
      for (let k = j + 1; k < count - 2; k += 1) {
        for (let l = k + 1; l < count - 1; l += 1) {
          for (let m = l + 1; m < count; m += 1) {
            const hand = evaluateFive([parsed[i], parsed[j], parsed[k], parsed[l], parsed[m]]);
            if (!best || compareHands(hand, best) > 0) {
              best = hand;
            }
          }
        }
      }
    }
  }
  if (!best) {
    throw new Error("Failed to evaluate hand.");
  }
  return best;
}

export function compareHands(a: HandRank, b: HandRank): number {
  if (a.category !== b.category) {
    return a.category - b.category;
  }
  const length = Math.max(a.ranks.length, b.ranks.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (a.ranks[i] ?? 0) - (b.ranks[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

function evaluateFive(cards: Card[]): HandRank {
  const ranks = cards.map((card) => card.rank).sort((a, b) => b - a);
  const suits = cards.map((card) => card.suit);
  const isFlush = suits.every((suit) => suit === suits[0]);
  const straightHigh = straightHighRank(ranks);
  const isStraight = straightHigh !== null;

  const counts = countRanks(ranks);
  const countEntries = Array.from(counts.entries()).sort((a, b) => {
    if (a[1] !== b[1]) {
      return b[1] - a[1];
    }
    return b[0] - a[0];
  });

  if (isStraight && isFlush) {
    return buildHand(8, [straightHigh]);
  }

  if (countEntries[0]?.[1] === 4) {
    const quadRank = countEntries[0][0];
    const kicker = countEntries[1][0];
    return buildHand(7, [quadRank, kicker]);
  }

  if (countEntries[0]?.[1] === 3 && countEntries[1]?.[1] === 2) {
    return buildHand(6, [countEntries[0][0], countEntries[1][0]]);
  }

  if (isFlush) {
    return buildHand(5, ranks);
  }

  if (isStraight) {
    return buildHand(4, [straightHigh]);
  }

  if (countEntries[0]?.[1] === 3) {
    const kickers = countEntries
      .slice(1)
      .map(([rank]) => rank)
      .sort((a, b) => b - a);
    return buildHand(3, [countEntries[0][0], ...kickers]);
  }

  if (countEntries[0]?.[1] === 2 && countEntries[1]?.[1] === 2) {
    const highPair = Math.max(countEntries[0][0], countEntries[1][0]);
    const lowPair = Math.min(countEntries[0][0], countEntries[1][0]);
    const kicker = countEntries[2][0];
    return buildHand(2, [highPair, lowPair, kicker]);
  }

  if (countEntries[0]?.[1] === 2) {
    const kickers = countEntries
      .slice(1)
      .map(([rank]) => rank)
      .sort((a, b) => b - a);
    return buildHand(1, [countEntries[0][0], ...kickers]);
  }

  return buildHand(0, ranks);
}

function buildHand(category: number, ranks: number[]): HandRank {
  return {
    category,
    ranks,
    name: HAND_NAMES[category] ?? "Unknown",
  };
}

function countRanks(ranks: number[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const rank of ranks) {
    counts.set(rank, (counts.get(rank) ?? 0) + 1);
  }
  return counts;
}

function straightHighRank(ranks: number[]): number | null {
  const unique = Array.from(new Set(ranks)).sort((a, b) => b - a);
  if (unique.length !== 5) {
    return null;
  }
  const high = unique[0];
  const low = unique[4];
  if (high - low === 4) {
    return high;
  }
  const wheel = [14, 5, 4, 3, 2];
  for (let i = 0; i < wheel.length; i += 1) {
    if (unique[i] !== wheel[i]) {
      return null;
    }
  }
  return 5;
}

function parseCard(card: string): Card {
  if (card.length < 2) {
    throw new Error(`Invalid card: ${card}`);
  }
  const rankChar = card[0];
  const suit = card[1];
  const rank = RANK_ORDER[rankChar];
  if (!rank || !suit) {
    throw new Error(`Invalid card: ${card}`);
  }
  return { rank, suit };
}

export type RulesSection = {
  title: string;
  paragraphs: string[];
};

export type HandRanking = {
  name: string;
  description: string;
};

export const HAND_RANKINGS: HandRanking[] = [
  {
    name: "Five of a Kind",
    description:
      "Highest possible hand and can occur only with at least one wild card (such as a joker), for example four 10s and a wild card or two queens and three wild cards.",
  },
  {
    name: "Straight Flush",
    description:
      "Highest hand without wilds: five cards of the same suit in sequence, such as 10-9-8-7-6 of hearts.",
  },
  {
    name: "Four of a Kind",
    description: "Four cards of the same rank, such as four aces or four 3s.",
  },
  {
    name: "Full House",
    description: "Three cards of one rank and two cards of another rank, such as three 8s and two 4s.",
  },
  {
    name: "Flush",
    description:
      "Five cards of the same suit, but not all in sequence, such as Q-10-7-6-2 of clubs.",
  },
  {
    name: "Straight",
    description:
      "Five cards in sequence, but not all of the same suit, for example 9H-8C-7S-6D-5H.",
  },
  {
    name: "Three of a Kind",
    description:
      "Three cards of the same rank with two other cards of different ranks, such as three jacks with a seven and a four.",
  },
  {
    name: "Two Pair",
    description:
      "A pair of one rank, a pair of another rank, plus a fifth card, such as Q-Q-7-7-4.",
  },
  {
    name: "One Pair",
    description:
      "One pair with the other three cards all of different ranks, such as 10-10-K-4-3.",
  },
  {
    name: "No Pair",
    description:
      "No matching ranks, no straight, and no flush. When more than one player has no pair, the highest card determines the winner (ace-high beats king-high).",
  },
];

export const RULE_SECTIONS: RulesSection[] = [
  {
    title: "The Pack",
    paragraphs: ["The standard 52-card pack is used."],
  },
  {
    title: "Object of the Game",
    paragraphs: [
      "Before and after each card is revealed, players take turns to bet. To stay in the hand and see the next card, all players must have put the same amount of chips in the pot as each other.",
      "The best poker hand wins the pot.",
    ],
  },
  {
    title: "The Deal",
    paragraphs: [
      "Every player is dealt two cards, for their eyes only.",
      "The dealer spreads five community cards: three at once, then another, then another, which can be used by all players to make their best five-card hand.",
    ],
  },
  {
    title: "The Play",
    paragraphs: [
      "In Hold'em, each player is dealt two private hole cards that belong to them alone.",
      "Five community cards are dealt face-up to form the board. All players use these shared cards with their hole cards to make the best five-card hand.",
      "A player may use any combination of the seven cards available, using zero, one, or two of their hole cards.",
    ],
  },
  {
    title: "The Blinds",
    paragraphs: [
      "The button marks the dealer. The player immediately clockwise from the button posts the small blind; the next player posts the big blind, typically twice the size of the small blind.",
      "In Limit games, the big blind equals the small bet and the small blind is typically half the big blind (for example, $2/$4 has $1 and $2; $15/$30 has $10 and $15).",
      "In Pot Limit and No Limit games, tables are referred to by the blind size (for example, $1/$2).",
      "Depending on the structure, each player may also post an ante.",
      "After blinds are posted and hole cards are dealt, action starts with the player under the gun (immediately clockwise from the big blind) and proceeds clockwise around the table.",
    ],
  },
  {
    title: "Player Betting Options",
    paragraphs: [
      "Actions are fold, check, bet, call, or raise.",
      "If no bet has been made, a player may check or bet. After a bet, players may fold, call, or raise.",
      "To call is to match the amount bet. To raise is to match the bet and increase it.",
    ],
  },
  {
    title: "Pre-Flop",
    paragraphs: [
      "After seeing hole cards, players may call or raise the big blind. Action starts to the left of the big blind, which is a live bet.",
      "For example, if the big blind is $2, it costs $2 to call or at least $4 to raise.",
      "Action then proceeds clockwise around the table.",
      "Betting continues until all active players have placed equal bets in the pot.",
    ],
  },
  {
    title: "The Flop",
    paragraphs: [
      "Three community cards are dealt face-up.",
      "Betting begins with the active player immediately clockwise from the button. If nobody bets, players may check.",
    ],
  },
  {
    title: "The Turn",
    paragraphs: [
      "The fourth community card is dealt face-up.",
      "Another betting round begins with the active player immediately clockwise from the button.",
    ],
  },
  {
    title: "The River",
    paragraphs: [
      "The fifth and final community card is dealt face-up.",
      "Betting begins with the active player immediately clockwise from the button.",
    ],
  },
  {
    title: "The Showdown",
    paragraphs: [
      "If more than one player remains after the final betting round, the last bettor or raiser shows first. If there was no bet on the final round, the player immediately clockwise from the button shows first.",
      "The player with the best five-card hand wins the pot. Ties split the pot. All suits are equal.",
    ],
  },
];

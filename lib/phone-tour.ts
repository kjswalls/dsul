import type { AICapabilities } from './ai-registry';

/**
 * The phone's first-run tour (mobile overhaul phase 6, F2; mock #d-r16 "F2
 * Three cards first"): three cards over the relay field, each with a sample
 * on frosted glass, Next and Skip, ending on the empty Today. It replaces the
 * spotlight tour on the phone only (components/onboarding/onboarding-tour.tsx
 * stays the desktop's), and keeps its state in the same place: the onboarding
 * flag (user_settings.onboarding_completed, lib/onboarding-watch.ts).
 *
 * Copy is the mock's, word for word. The AI has no name.
 */

/** What the third card is about, read off the AI gate once. */
export type PhoneTourAI = 'model' | 'byo' | null;

/**
 * 'model' while something answers in chat; 'byo' while the gate invites setup
 * (`askInvite`); null otherwise (unknown, failed, said No AI, chat off here),
 * and then the tour is two cards: the phone stays quiet about AI it cannot offer.
 */
export function phoneTourAI(c: Pick<AICapabilities, 'canChat' | 'askInvite'>): PhoneTourAI {
  return c.canChat ? 'model' : c.askInvite ? 'byo' : null;
}

export interface PhoneTourCard {
  id: 'capture' | 'braindump' | 'ask' | 'byo';
  title: string;
  body: string;
}

export const PHONE_TOUR_CAPTURE: PhoneTourCard = {
  id: 'capture',
  title: 'Get it out of your head.',
  body: "Type anything in the field, half thoughts too. What doesn't get done waits at the top of tomorrow, never as a pile of overdue.",
};

export const PHONE_TOUR_BRAINDUMP: PhoneTourCard = {
  id: 'braindump',
  title: 'A place for the rest.',
  body: "Things with no day yet wait in Braindump, the drawer behind the top left key. Drag one up when it's time.",
};

export const PHONE_TOUR_ASK: PhoneTourCard = {
  id: 'ask',
  title: 'Ask about your day.',
  body: 'Ask can move things, break a task into steps or plan your week. Every change shows first, and can be undone.',
};

export const PHONE_TOUR_BYO: PhoneTourCard = {
  id: 'byo',
  title: 'Bring your own AI.',
  body: "Connect the AI you already use and ask about your day. It's optional: dsul works the same without it, and you can set it up later in Settings.",
};

/** The providers the third card names with no model connected (Settings → AI offers each). */
export const PHONE_TOUR_PROVIDERS = ['OpenAI', 'Anthropic', 'Google Gemini', 'OpenRouter', 'OpenClaw'] as const;

export const PHONE_TOUR_NEXT = 'Next';
export const PHONE_TOUR_SKIP = 'Skip';
export const PHONE_TOUR_START = 'Start';
export const PHONE_TOUR_SET_UP_AI = 'Set up AI';

/** The cards for an AI answer, in order. */
export function phoneTourCards(ai: PhoneTourAI): PhoneTourCard[] {
  const cards = [PHONE_TOUR_CAPTURE, PHONE_TOUR_BRAINDUMP];
  if (ai === 'model') cards.push(PHONE_TOUR_ASK);
  if (ai === 'byo') cards.push(PHONE_TOUR_BYO);
  return cards;
}

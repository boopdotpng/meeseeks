import { msg } from "gt-react";

import type { MessageResolver } from "./i18n/messages";

const GREETINGS = [
  msg("I'm Mr. Meeseeks, look at me!"),
  msg("Ooh yeah, can do!"),
  msg("What's your request?"),
  msg("Ooh, pick me!"),
];

export function pickMeeseeksGreeting(resolve: MessageResolver): string {
  return resolve(GREETINGS[Math.floor(Math.random() * GREETINGS.length)] ?? GREETINGS[0]!);
}

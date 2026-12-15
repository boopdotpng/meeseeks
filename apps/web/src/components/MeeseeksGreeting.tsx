import { useMessages } from "gt-react";
import { useState } from "react";

import { pickMeeseeksGreeting } from "../meeseeksCopy";

export function MeeseeksGreeting() {
  const m = useMessages();
  const [greeting] = useState(() => pickMeeseeksGreeting(m));
  return greeting;
}

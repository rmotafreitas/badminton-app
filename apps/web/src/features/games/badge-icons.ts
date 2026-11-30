import type { BadgeId } from "@bb/contracts";
import {
  ArrowsClockwiseIcon,
  CalendarCheckIcon,
  CrownIcon,
  FireIcon,
  HandshakeIcon,
  type Icon,
  LightningIcon,
  MountainsIcon,
  ShuffleIcon,
  SwordIcon,
  TrophyIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";

/** One icon per badge, shared by the badges card, the toasts and the recaps. */
export const BADGE_ICONS: Record<BadgeId, Icon> = {
  regular: CalendarCheckIcon,
  winner: TrophyIcon,
  streak: FireIcon,
  giantKiller: SwordIcon,
  comeback: ArrowsClockwiseIcon,
  clutch: LightningIcon,
  dominant: CrownIcon,
  allRounder: ShuffleIcon,
  social: UsersThreeIcon,
  partnership: HandshakeIcon,
  peak: MountainsIcon,
};

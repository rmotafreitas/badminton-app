import {
  AnchorIcon,
  ArrowsClockwiseIcon,
  BarbellIcon,
  ButterflyIcon,
  HourglassIcon,
  type Icon,
  LightningIcon,
  MoonStarsIcon,
  RocketLaunchIcon,
  SunHorizonIcon,
  SwordIcon,
  TargetIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import type { PlayerType } from "@bb/contracts";

/** Each player type's colours, like Wrapped's colour per mood: the image's background when there's no cover photo. */
export const TYPE_GRADIENTS: Record<PlayerType, [string, string, string]> = {
  comebackKid: ["#ff5f6d", "#f7797d", "#ffb347"],
  clutch: ["#2b0a8f", "#5b21d6", "#9d4edd"],
  giantSlayer: ["#7a0c3f", "#c2185b", "#f06292"],
  risingStar: ["#c2410c", "#ea580c", "#f59e0b"],
  marathoner: ["#065f46", "#0d9488", "#34d399"],
  ironPlayer: ["#1f2937", "#334155", "#3b82f6"],
  socialButterfly: ["#be185d", "#e11d48", "#fb923c"],
  doublesMaestro: ["#0c4a6e", "#0e7490", "#22d3ee"],
  singlesSpecialist: ["#172554", "#1e3a8a", "#6366f1"],
  nightOwl: ["#0f0c29", "#302b63", "#4c3a8f"],
  earlyBird: ["#f97316", "#fb7185", "#fcd34d"],
  steady: ["#0a5a33", "#15803d", "#34a853"],
};

/** Each player type's icon: big and faint behind the headline, small next to it. */
export const TYPE_ICONS: Record<PlayerType, Icon> = {
  comebackKid: ArrowsClockwiseIcon,
  clutch: LightningIcon,
  giantSlayer: SwordIcon,
  risingStar: RocketLaunchIcon,
  marathoner: HourglassIcon,
  ironPlayer: BarbellIcon,
  socialButterfly: ButterflyIcon,
  doublesMaestro: UsersThreeIcon,
  singlesSpecialist: TargetIcon,
  nightOwl: MoonStarsIcon,
  earlyBird: SunHorizonIcon,
  steady: AnchorIcon,
};

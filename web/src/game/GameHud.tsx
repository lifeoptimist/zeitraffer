import type { LineInfo, StopInfo } from '@dl/shared';
import { Icon, LineBadge } from '../components/common';
import { duration } from '../format';
import { useNow } from '../hooks/prefs';
import type { GameState } from './rules';

interface Props {
  game: GameState;
  stops: Map<string, StopInfo>;
  lines: Map<string, LineInfo>;
  best: number | null;
  onOpenStop(id: string): void;
  onOpenVehicle(id: string): void;
}

/** Spielanzeige unter der Suche – ein Tipp öffnet Haltestelle oder Fahrzeug */
export function GameHud({ game, stops, lines, best, onOpenStop, onOpenVehicle }: Props) {
  const now = useNow(1000);
  const p = game.phase;
  const target = stops.get(game.targetId)?.name ?? 'Ziel';
  const name = (id: string) => stops.get(id)?.name ?? id;
  const transfers = Math.max(0, game.boardings - 1);

  let status: React.ReactNode;
  let open = () => onOpenStop(game.targetId);
  if (p.kind === 'won') {
    status = `Geschafft mit ${transfers}× Umsteigen${
      best !== null && best === p.durationMs ? ' – neue Bestzeit!' : ''
    }`;
  } else if (p.kind === 'waiting') {
    open = () => onOpenStop(p.at);
    status = p.plan ? (
      <>
        An {name(p.at)}: warte auf <LineBadge line={lines.get(p.plan.lineId)} size="sm" /> →{' '}
        {p.plan.headsign}
      </>
    ) : (
      `Du bist an ${name(p.at)} – wähle eine Abfahrt`
    );
    if (p.plan) {
      const vid = p.plan.vehicleId;
      open = () => onOpenVehicle(vid);
    }
  } else {
    const vid = p.vehicleId;
    open = () => onOpenVehicle(vid);
    status = (
      <>
        <LineBadge line={lines.get(p.lineId)} size="sm" /> →{' '}
        {p.alightAt ? `Ausstieg ${name(p.alightAt)}` : p.headsign}
      </>
    );
  }

  const elapsed = p.kind === 'won' ? p.durationMs : now - game.startedAt;

  return (
    <button
      type="button"
      className={`game-hud ${p.kind === 'won' ? 'won' : ''}`}
      onClick={open}
      aria-label={`Umsteige-Rallye: Ziel ${target}`}
    >
      <span className="game-hud-icon" aria-hidden="true">
        <Icon name="flag" size={20} />
      </span>
      <span className="game-hud-main">
        <span className="game-hud-target">Ziel: {target}</span>
        <span className="game-hud-status">{status}</span>
      </span>
      <span className="game-hud-time">
        {duration(elapsed)}
        <small>{transfers}× umgest.</small>
      </span>
    </button>
  );
}

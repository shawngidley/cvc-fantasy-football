import { useMemo } from "react";
import { Trophy } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { TeamLogo } from "@/components/TeamLogo";
import { BYE_SEEDS, PLAYOFF_TEAMS } from "@shared/playoffSeeding";
import { buildPlayoffPicture, playoffStatusLabel as statusLabel, playoffStatusTone as statusTone } from "@/lib/playoffPicture";
import { buildPostseasonBracket } from "@shared/postseasonBracket";

type BracketSide = { name: string; score?: number | null; winner?: boolean; seed?: number | null };
type BracketMatch = { first: BracketSide; second: BracketSide; state?: string | null };

const scoreText = (side: BracketSide, state?: string | null) => (state === "final" || state === "live") && typeof side.score === "number" ? side.score.toFixed(1) : "—";

function BracketGame({ title, week, match, championship = false, toilet = false }: { title: string; week: string; match: BracketMatch; championship?: boolean; toilet?: boolean }) {
  const header = championship ? "flex items-center gap-2 bg-gradient-to-r from-[#dcae37] to-[#f3cd65] px-4 py-2.5" : toilet ? "border-b-4 border-slate-400 bg-[#3b3f46] px-4 py-2.5 text-white" : "border-b-4 border-cvc-accent bg-[#123040] px-4 py-2.5 text-white";
  return <section className="overflow-hidden rounded-xl border border-white/10 bg-white text-cvc-deep shadow-[0_8px_24px_rgba(0,0,0,0.16)]"><div className={header}>{championship ? <Trophy size={16}/> : null}<p className="font-display text-sm uppercase tracking-[0.08em]">{title} <span className="text-xs font-sans font-semibold opacity-70">— {week}{match.state === "final" ? " · Final" : match.state === "live" ? " · Live" : ""}</span></p></div><div className="px-4 py-2">{[match.first, match.second].map((side, index) => <div key={`${index}-${side.name}`} className={index ? "flex items-center justify-between py-2" : "flex items-center justify-between border-b border-slate-200 py-2"}><span className={side.winner ? "text-sm font-black" : match.state === "final" && (match.first.winner || match.second.winner) ? "text-sm font-medium text-slate-500" : "text-sm font-semibold"}>{side.seed ? `${side.seed}. ` : ""}{side.name}</span><span className={`font-display text-lg ${side.winner ? "text-cvc-deep" : "text-slate-400"}`}>{scoreText(side, match.state)}</span></div>)}</div></section>;
}

function Round({ title, children }: { title: string; children: React.ReactNode }) { return <section><p className="mb-3 text-center font-display text-sm uppercase tracking-[0.1em] text-white/85">{title}</p><div className="space-y-4">{children}</div></section>; }
function Connector() { return <div className="hidden items-center justify-center pt-20 text-2xl text-white/40 lg:flex">→</div>; }


export function CvcPlayoffs() {
  const overview = trpc.league.overview.useQuery(undefined, { refetchInterval: 60_000 });
  const built = useMemo(() => buildPlayoffPicture(overview.data), [overview.data]);
  const picture = built?.picture ?? null;

  if (overview.isLoading) return <div className="rounded-xl border border-dashed border-white/20 bg-white/5 p-7 text-center text-sm text-slate-300">Loading CVC playoff picture…</div>;
  if (overview.error || !overview.data?.season || !picture || !built) return <div className="rounded-xl border border-dashed border-white/20 bg-white/5 p-7 text-center text-sm text-slate-300">CVC playoff picture is not available yet.</div>;

  const season = overview.data.season;
  const { regularWeeks, finalWeeks, seasonOver } = built;
  const franchiseById = new Map((overview.data.franchises as any[]).map(franchise => [franchise.id, franchise]));
  const bracket = buildPostseasonBracket(picture, overview.data.matchups ?? [], regularWeeks);
  return <section className="mx-auto max-w-6xl pb-10">
    <header className="px-1 pt-2">
      <h1 className="font-display text-4xl uppercase tracking-[0.03em] text-white sm:text-5xl">CVC {season.year} Playoffs</h1>
      <p className="mt-1 text-sm text-white/70">{PLAYOFF_TEAMS}-team postseason · division winners get the byes · regular season ends after Week {regularWeeks}</p>
    </header>

    <section className="mt-6 overflow-hidden rounded-xl border border-[#2d5c3c] bg-white shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
      <div className="h-1 bg-[#dcae37]"/>
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#123040] px-5 py-3 text-white">
        <p className="font-display text-lg uppercase tracking-[0.08em]">{seasonOver ? "Final seeding" : "Playoff picture · if the season ended today"}</p>
        <p className="text-xs text-white/70">Through {finalWeeks} of {regularWeeks} weeks</p>
      </div>
      <ol className="divide-y divide-slate-200">{picture.seeds.map(entry => {
        const franchise = franchiseById.get(entry.id);
        const cutLine = entry.seed === PLAYOFF_TEAMS;
        const out = entry.status === "out";
        return <li key={entry.id} className={`px-4 py-3 sm:px-5 ${cutLine ? "border-b-4 border-b-[#dcae37]" : ""} ${out ? "bg-slate-50 text-slate-500" : "bg-white text-cvc-deep"}`}>
          <div className="flex items-center gap-3">
            <span className={`w-7 shrink-0 text-center font-display text-2xl leading-none ${out ? "text-slate-400" : "text-cvc-deep"}`}>{entry.seed}</span>
            <TeamLogo name={entry.name} abbreviation={franchise?.abbreviation} logoUrl={franchise?.logo_url} size="sm" className="shrink-0 border-slate-200"/>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold leading-tight">{entry.name}</p>
              <p className="truncate text-[11px] text-slate-500">{entry.division}{entry.divisionWinner ? " · division winner" : ""}</p>
            </div>
            <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.1em] ${statusTone(entry)}`}>{statusLabel(entry)}</span>
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 pl-10 text-xs sm:pl-[52px]">
            <span className="whitespace-nowrap"><span className="text-slate-500">Record</span> <b className="font-display text-base">{entry.wins}–{entry.losses}</b></span>
            <span className="whitespace-nowrap"><span className="text-slate-500">Div</span> <b>{entry.divisionWins}–{entry.divisionLosses}</b></span>
            <span className="whitespace-nowrap"><span className="text-slate-500">PF</span> <b>{entry.pointsFor.toFixed(2)}</b></span>
          </div>
          {entry.tiebreak ? <p className="mt-1 pl-10 text-[11px] leading-4 text-amber-800 sm:pl-[52px]">Tiebreak: {entry.tiebreak}</p> : null}
        </li>;
      })}</ol>
      {picture.notes.length ? <div className="border-t border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900">{picture.notes.map(note => <p key={note}>{note}</p>)}</div> : null}
      <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs leading-5 text-slate-600">
        <b className="text-cvc-deep">Tiebreakers, NFL style, division first.</b> Same division: head-to-head, then division record, then points scored. Different divisions: head-to-head, then points scored. With three or more teams tied, head-to-head only counts if one team beat (or lost to) all the others; whenever a step separates the group, the survivors start over at step one. A wild-card tie with two teams from one division is settled inside that division first.
      </div>
    </section>

    <section className="mt-6">
      <p className="mb-3 px-1 font-display text-lg uppercase tracking-[0.08em] text-white">{seasonOver ? "Bracket" : "Bracket if the season ended today"}</p>
      <div className="grid gap-4 lg:grid-cols-[1fr_auto_1fr_auto_1fr]">
        <Round title="Wild card">
          <BracketGame title="Wild Card A" week={bracket.wildCardWeek} match={bracket.wildCardA} />
          <BracketGame title="Wild Card B" week={bracket.wildCardWeek} match={bracket.wildCardB} />
        </Round>
        <Connector />
        <Round title="Semifinals">
          <BracketGame title="Semifinal A" week={bracket.semifinalWeek} match={bracket.semifinalA} />
          <BracketGame title="Semifinal B" week={bracket.semifinalWeek} match={bracket.semifinalB} />
        </Round>
        <Connector />
        <Round title="Championship">
          <BracketGame title="CVC Championship" week={bracket.championshipWeek} match={bracket.championship} championship />
        </Round>
      </div>
      <p className="mt-3 px-1 text-xs text-white/60">Seeds {Array.from({ length: BYE_SEEDS }, (_, i) => i + 1).join(" and ")} rest in the Wild Card round. Semifinal pairings re-seed: the 1 seed plays the lowest surviving seed. Semifinal losers are done.</p>
      {bracket.champion ? <p className="mt-2 px-1 font-display text-xl uppercase tracking-[0.06em] text-[#efc650]">CVC Champion: {bracket.champion}</p> : null}
    </section>

    <section className="mt-8">
      <p className="mb-1 px-1 font-display text-lg uppercase tracking-[0.08em] text-white">Toilet Bowl</p>
      <p className="mb-3 px-1 text-xs text-white/60">The four teams that missed the playoffs. 7 plays 10 and 8 plays 9 in {bracket.wildCardWeek}; the winners meet in {bracket.semifinalWeek}. The winner does not pay for lunch at next year's draft.</p>
      <div className="grid gap-4 lg:grid-cols-[1fr_auto_1fr]">
        <Round title="Round 1">
          <BracketGame title="Toilet Bowl A" week={bracket.wildCardWeek} match={bracket.toiletA} toilet />
          <BracketGame title="Toilet Bowl B" week={bracket.wildCardWeek} match={bracket.toiletB} toilet />
        </Round>
        <Connector />
        <Round title="Final">
          <BracketGame title="Toilet Bowl Final" week={bracket.semifinalWeek} match={bracket.toiletFinal} toilet />
        </Round>
      </div>
      {bracket.toiletWinner ? <p className="mt-2 px-1 font-display text-xl uppercase tracking-[0.06em] text-white">Free lunch: {bracket.toiletWinner}</p> : null}
    </section>
  </section>;
}

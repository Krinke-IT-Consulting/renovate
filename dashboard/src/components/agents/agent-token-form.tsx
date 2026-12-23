"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { CheckIcon, CopyIcon, TriangleAlertIcon } from "lucide-react";
import { createAgentToken } from "@/actions/agent-tokens";
import { StatusText } from "@/components/status/status";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  AGENT_NAME_HINT,
  AGENT_NAME_MAX,
  AGENT_NAME_PATTERN,
  AGENT_TIERS,
  AGENT_VALIDITIES,
  DEFAULT_TIER,
  DEFAULT_VALIDITY,
  expiryOf,
  tierLabel,
  type AgentTierValue,
  type AgentValidity,
  type CreateTokenState,
} from "@/domain/agent-tokens";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const BASE =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-60";
const PRIMARY = "bg-olive text-papier hover:bg-rheinblau aria-disabled:hover:bg-olive";
const QUIET = "text-ink ring-1 ring-rheinblau-tief/55 ring-inset hover:text-rheinblau hover:ring-rheinblau";

type Created = Extract<CreateTokenState, { status: "created" }>;

/** Einmalige Anzeige: der Wert lebt nur in diesem Zustand und verschwindet mit "Fertig" oder dem Neuladen. */
function Reveal({ created, onClose }: { created: Created; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [copy, setCopy] = useState<"idle" | "ok" | "failed">("idle");
  useEffect(() => heading.current?.focus(), []);

  async function copyValue() {
    try {
      await navigator.clipboard.writeText(created.token);
      setCopy("ok");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <section aria-labelledby="agent-token-reveal" className="mb-6 rounded-lg bg-surface p-4">
      <h3 id="agent-token-reveal" ref={heading} tabIndex={-1} className="text-base font-semibold outline-none">
        Zugang „{created.name}“ ist angelegt
      </h3>
      <p className="mt-2 max-w-prose text-sm text-ink-soft">
        Der Wert erscheint nur jetzt. Das Dashboard speichert ihn nicht und kann ihn später nicht erneut anzeigen. Kopieren
        Sie ihn, bevor Sie diese Anzeige schließen.
      </p>
      <p
        data-testid="agent-token-value"
        className="mt-3 rounded-lg bg-papier px-3 py-3 font-mono text-sm break-all text-ink shadow-karte-flach select-all"
      >
        {created.token}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={copyValue} className={cn(BASE, PRIMARY)}>
          <CopyIcon aria-hidden="true" className="size-4" />
          Wert kopieren
        </button>
        <button type="button" onClick={onClose} className={cn(BASE, QUIET)}>
          Fertig
        </button>
      </div>
      <div role="status" className="mt-2 text-sm">
        {copy === "ok" ? <StatusText tone="erfolg">In die Zwischenablage kopiert.</StatusText> : null}
        {copy === "failed" ? (
          <StatusText tone="warnung">Kopieren ist nicht möglich. Markieren Sie den Wert von Hand.</StatusText>
        ) : null}
      </div>
    </section>
  );
}

export function AgentTokenForm() {
  const [name, setName] = useState("");
  const [tier, setTier] = useState<AgentTierValue>(DEFAULT_TIER);
  const [validity, setValidity] = useState<AgentValidity>(DEFAULT_VALIDITY);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const [pending, startTransition] = useTransition();
  const nameRef = useRef<HTMLInputElement>(null);

  const trimmed = name.trim();
  const nameValid = trimmed.length > 0 && trimmed.length <= AGENT_NAME_MAX && AGENT_NAME_PATTERN.test(trimmed);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (!nameValid) {
      setError(trimmed ? `Der Name enthält unzulässige Zeichen. Erlaubt sind ${AGENT_NAME_HINT}` : "Bitte geben Sie einen Namen an.");
      nameRef.current?.focus();
      return;
    }
    setError(null);
    setOpen(true);
  }

  function confirm() {
    startTransition(async () => {
      const result = await createAgentToken({ name: trimmed, tier, validity });
      if (result.status === "created") {
        setCreated(result);
        setName("");
        setTier(DEFAULT_TIER);
        setValidity(DEFAULT_VALIDITY);
        setError(null);
      } else {
        setError(result.message);
        nameRef.current?.focus();
      }
    });
  }

  const expiry = expiryOf(validity, new Date());
  const expiryText = expiry ? `Er läuft am ${formatDate(expiry)} ab.` : "Er läuft nie ab und gilt, bis Sie ihn widerrufen.";

  return (
    <section aria-labelledby="agent-token-new" className="mb-8 rounded-xl bg-papier p-4 shadow-karte sm:p-5">
      <h2 id="agent-token-new" className="text-base font-semibold">
        Neuen Zugang anlegen
      </h2>
      <div className="mt-4">{created ? <Reveal created={created} onClose={() => setCreated(null)} /> : null}</div>

      <form onSubmit={onSubmit} noValidate className="space-y-6">
        <div>
          <label htmlFor="agent-token-name" className="block text-sm font-semibold">
            Name
          </label>
          <p id="agent-token-name-hint" className="mt-1 text-sm text-ink-soft">
            Zum Beispiel renovate-verwalter. Der Name steht im Protokoll als agent:Name. {AGENT_NAME_HINT}
          </p>
          <input
            id="agent-token-name"
            ref={nameRef}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={AGENT_NAME_MAX}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={error ? "agent-token-name-hint agent-token-error" : "agent-token-name-hint"}
            aria-invalid={error ? true : undefined}
            className="mt-2 h-11 w-full max-w-md rounded-lg bg-papier px-3 text-sm ring-1 ring-rheinblau-tief/55 ring-inset placeholder:text-ink-soft focus-visible:ring-2 focus-visible:ring-rheinblau"
          />
        </div>

        <fieldset>
          <legend className="text-sm font-semibold">Stufe</legend>
          <p className="mt-1 text-sm text-ink-soft">Die Stufe begrenzt, was der Agent tun darf. Jede Stufe schließt die niedrigeren ein.</p>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            {AGENT_TIERS.map((t) => (
              <label
                key={t.value}
                className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg bg-papier p-3 ring-1 ring-rheinblau-tief/55 ring-inset has-checked:bg-surface has-checked:ring-2 has-checked:ring-rheinblau has-focus-visible:ring-2 has-focus-visible:ring-rheinblau"
              >
                <input
                  type="radio"
                  name="tier"
                  value={t.value}
                  checked={tier === t.value}
                  onChange={() => setTier(t.value)}
                  className="mt-1 size-4 shrink-0 accent-rheinblau"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">
                    Stufe {t.value}: {t.label}
                  </span>
                  <span className="block text-sm text-ink-soft">{t.text}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-semibold">Gültigkeit</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {AGENT_VALIDITIES.map((v) => (
              <label
                key={v.value}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-papier px-3 text-sm font-medium ring-1 ring-rheinblau-tief/55 ring-inset has-checked:bg-surface has-checked:ring-2 has-checked:ring-rheinblau has-focus-visible:ring-2 has-focus-visible:ring-rheinblau"
              >
                <input
                  type="radio"
                  name="validity"
                  value={v.value}
                  checked={validity === v.value}
                  onChange={() => setValidity(v.value)}
                  className="size-4 accent-rheinblau"
                />
                {v.label}
              </label>
            ))}
          </div>
          {validity === "unlimited" ? (
            <p className="mt-2 flex max-w-prose items-start gap-2 text-sm font-medium text-status-warnung">
              <TriangleAlertIcon aria-hidden="true" strokeWidth={2.25} className="mt-0.5 size-4 shrink-0" />
              Ein unbegrenzter Zugang läuft nie ab. Er gilt, bis Sie ihn widerrufen.
            </p>
          ) : null}
        </fieldset>

        <div>
          <button type="submit" aria-disabled={pending} className={cn(BASE, PRIMARY)}>
            <CheckIcon aria-hidden="true" className="size-4" />
            {pending ? "Wird angelegt …" : "Zugang anlegen"}
          </button>
          <div id="agent-token-error" role="alert" className="mt-2 max-w-prose text-sm">
            {error ? <StatusText tone="fehler" className="items-start">{error}</StatusText> : null}
          </div>
        </div>
      </form>

      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Zugang „{trimmed}“ anlegen?</AlertDialogTitle>
            <AlertDialogDescription>
              Der Zugang bekommt {tierLabel(tier)}. {expiryText} Den Wert zeigt das Dashboard danach genau einmal an.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={cn(BASE, QUIET)}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction className={cn(BASE, PRIMARY)} onClick={confirm}>
              Zugang anlegen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

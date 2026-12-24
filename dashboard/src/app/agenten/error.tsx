"use client";

/** Fehlerzustand der Seite Agenten-Zugänge: keine technischen Details, nur der Weg zurück. */
export default function Error({ reset }: { reset: () => void }) {
  return (
    <section role="alert" className="rounded-xl bg-papier p-6 shadow-karte">
      <h1 className="text-lg font-semibold">Die Agenten-Zugänge konnten nicht geladen werden.</h1>
      <p className="mt-2 max-w-prose text-ink-soft">Bitte versuchen Sie es noch einmal. Die Zugänge selbst sind nicht betroffen.</p>
      <button
        type="button"
        onClick={() => reset()}
        className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-olive px-4 text-sm font-semibold text-papier transition-colors hover:bg-rheinblau"
      >
        Erneut versuchen
      </button>
    </section>
  );
}

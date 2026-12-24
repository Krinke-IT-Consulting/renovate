export const navItems = [
  { href: "/", label: "Übersicht" },
  { href: "/repos", label: "Repos" },
  { href: "/pull-requests", label: "Pull Requests" },
  { href: "/jobs", label: "Jobs" },
  { href: "/probleme", label: "Probleme" },
  { href: "/agenten", label: "Agenten" },
] as const;

// Abmeldung am Outpost (Pfad wird von Traefik an den Outpost geroutet, design.md, Entscheidung 5):
// beendet die Sitzung dort und leitet zum Abmelden bei Authentik weiter.
export const LOGOUT_URL = "/outpost.goauthentik.io/sign_out";
export const APP_NAME = "Krinke-IT - Update Zentrale";

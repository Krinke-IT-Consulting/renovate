# agent-access Specification

## Purpose
Gibt Agenten (etwa in Paperclip) über einen MCP-Endpunkt des Dashboards abgestuften Zugriff auf die Renovate-Plattform:
lesen, anstoßen, mergen und eingreifen, mit Tokens, die nur der Betreiber ausgibt, und mit derselben Prüfung und
Protokollierung wie in der Oberfläche.

## Requirements

### Requirement: Agenten-Tokens anlegen
Der Betreiber MUST in der Oberfläche Agenten-Tokens anlegen können, mit Name, Stufe (0 bis 3) und Gültigkeit (30, 90,
365 Tage oder unbegrenzt; Vorgabe 90 Tage). Der Name MUST unter den aktiven Tokens eindeutig sein. Den Wert MUST das
Dashboard genau einmal direkt nach dem Anlegen anzeigen. Gespeichert MUST nur ein Hash und ein kurzes Präfix zur
Wiedererkennung werden. Das Anlegen MUST bestätigt werden und im AuditLog stehen.

#### Scenario: Token anlegen
- **WHEN** der Betreiber „renovate-verwalter“ mit Stufe 2 und 90 Tagen anlegt und bestätigt
- **THEN** zeigt das Dashboard den Wert einmal mit Kopier-Schaltfläche, die Liste führt den Zugang mit Präfix, Stufe und
  Ablaufdatum, und das AuditLog enthält den Eintrag mit dem Namen des Betreibers

#### Scenario: Wert später ansehen
- **WHEN** der Betreiber die Seite nach dem Anlegen neu lädt
- **THEN** ist der Wert nirgends mehr sichtbar, nur das Präfix

#### Scenario: Name schon vergeben
- **WHEN** der Betreiber einen Namen wählt, den ein aktives Token schon trägt
- **THEN** entsteht kein Token, und die Meldung nennt den Grund

#### Scenario: Unbegrenzt gültig
- **WHEN** der Betreiber „unbegrenzt“ wählt
- **THEN** nennt der Bestätigungsdialog ausdrücklich, dass das Token nie abläuft, und die Liste zeigt „läuft nicht ab“

### Requirement: Agenten-Tokens widerrufen und ablaufen lassen
Der Betreiber MUST jedes aktive Token widerrufen können; der Widerruf MUST bestätigt werden und im AuditLog stehen. Ein
widerrufenes oder abgelaufenes Token MUST ab der nächsten Anfrage abgelehnt werden. Die Liste MUST je Token Name, Stufe,
Präfix, Ablauf, letzte Nutzung und Status (aktiv, abgelaufen, widerrufen) zeigen.

#### Scenario: Widerruf
- **WHEN** der Betreiber ein aktives Token widerruft
- **THEN** lehnt der Endpunkt die nächste Anfrage mit diesem Token ab, und die Liste zeigt es als widerrufen

#### Scenario: Ablauf
- **WHEN** ein Token mit 30 Tagen Gültigkeit 30 Tage alt ist
- **THEN** lehnt der Endpunkt es ab, ohne dass jemand eingreift

### Requirement: Nur der Betreiber verwaltet Tokens
Tokens MUST NOT anders als über die Oberfläche mit gültiger Sitzung angelegt, geändert oder widerrufen werden können.
Kein Werkzeug des MCP-Endpunkts MUST Tokens, Stufen oder Einstellungen des Dashboards ändern können.

#### Scenario: Agent fragt nach mehr Rechten
- **WHEN** ein Agent die Werkzeugliste des Endpunkts abruft
- **THEN** enthält sie kein Werkzeug, das Tokens oder Stufen betrifft

### Requirement: Token-Prüfung am Endpunkt
Jede Anfrage an `/mcp` MUST ein Token im `Authorization`-Header tragen, mit oder ohne Präfix `Bearer`. Nur ein
bekanntes, nicht widerrufenes, nicht abgelaufenes Token MUST Zugriff geben. Sonst MUST die Antwort 401 mit
`WWW-Authenticate: Bearer` sein, ohne Daten und ohne Hinweis auf den Grund. Ist die Prüfung nicht möglich, MUST der
Endpunkt ablehnen. Token-Werte MUST NOT in Logs oder Meldungen erscheinen.

#### Scenario: Ohne Token
- **WHEN** jemand `/mcp` ohne `Authorization`-Header aufruft
- **THEN** antwortet das Dashboard mit 401 und `WWW-Authenticate: Bearer`

#### Scenario: Falsches Token
- **WHEN** jemand `/mcp` mit einem unbekannten oder widerrufenen Token aufruft
- **THEN** antwortet das Dashboard mit 401, und die Antwort unterscheidet nicht zwischen unbekannt, widerrufen und
  abgelaufen

#### Scenario: Sitzungs-Cookie statt Token
- **WHEN** ein angemeldeter Browser `/mcp` mit gültiger Authentik-Sitzung, aber ohne Token aufruft
- **THEN** antwortet das Dashboard mit 401; die Sitzung ersetzt kein Token

#### Scenario: Datenbank nicht erreichbar
- **WHEN** die Token-Prüfung die Datenbank nicht erreicht
- **THEN** lehnt der Endpunkt die Anfrage ab und führt kein Werkzeug aus

### Requirement: Letzte Nutzung
Bei jeder angenommenen Anfrage MUST das Dashboard die letzte Nutzung des Tokens festhalten, höchstens einmal je Minute
und Token.

#### Scenario: Nutzung sichtbar
- **WHEN** ein Agent das Token um 10:00 und 10:00:30 nutzt
- **THEN** zeigt die Liste „zuletzt genutzt“ um 10:00, und es gab höchstens eine Schreiboperation dafür

### Requirement: Keine OAuth-Anmeldung
Der Endpunkt MUST keine OAuth-Anmeldung anbieten. Anfragen an `/.well-known/oauth-protected-resource` und
`/.well-known/oauth-authorization-server` (auch mit angehängtem Pfad) MUST mit 404 beantwortet werden, ohne Login und
ohne Weiterleitung, damit ein MCP-Client auf die Eingabe eines Tokens ausweicht.

#### Scenario: Erkennung durch Paperclip
- **WHEN** Paperclip beim Prüfen der Adresse `/.well-known/oauth-protected-resource/mcp` abruft
- **THEN** antwortet das Dashboard mit 404, und Paperclip bietet die Eingabe eines Tokens an

### Requirement: Stufen begrenzen die Werkzeuge
Jedes Token MUST genau eine Stufe tragen, die die erreichbaren Werkzeuge nach oben begrenzt: 0 lesen, 1 anstoßen,
2 mergen, 3 eingreifen; jede Stufe schließt die niedrigeren ein. Die Werkzeugliste MUST nur Werkzeuge bis zur Stufe des
Tokens enthalten. Der Aufruf eines höheren Werkzeugs MUST abgelehnt werden, mit einer Meldung, die die nötige Stufe nennt.

#### Scenario: Werkzeugliste nach Stufe
- **WHEN** ein Agent mit einem Token der Stufe 1 die Werkzeugliste abruft
- **THEN** enthält sie die Werkzeuge der Stufen 0 und 1, aber kein Merge-Werkzeug

#### Scenario: Aufruf über der Stufe
- **WHEN** ein Agent mit Stufe 1 ein Werkzeug der Stufe 2 aufruft
- **THEN** wird nichts ausgeführt, und die Meldung nennt Stufe 2 als Voraussetzung

### Requirement: Stufe 0 – Lesen
Mit Stufe 0 MUST ein Agent lesen können: Übersicht mit Kennzahlen und Abgleich-Stempel; Repos mit Onboarding- und
Build-Check-Status; Details eines Repos; offene Update-PRs mit Repo, Nummer, Titel, Link, Update-Typ, Paketen,
CI-Status, Automerge, Alter und Head-Commit, filterbar nach Repo, Typ und CI; offene Probleme; Jobs mit Status und
Logauszug. Lesende Werkzeuge MUST NOT etwas ändern oder protokollieren.

#### Scenario: Rote PRs finden
- **WHEN** ein Agent die offenen PRs mit CI-Status `failure` abfragt
- **THEN** erhält er genau die offenen Update-PRs mit roter CI, jeweils mit Repo, Nummer, Link und Head-Commit

#### Scenario: Fehlerursache eines Jobs
- **WHEN** ein Agent die Jobs eines Repos mit Problem `job_failed` abfragt
- **THEN** erhält er den letzten Job mit Status und dem gespeicherten Logauszug

### Requirement: Stufe 1 – Anstoßen
Mit Stufe 1 MUST ein Agent zusätzlich einen Renovate-Lauf für ein einzelnes Repo anstoßen und einen offenen Update-PR
neu aufbauen lassen können. Es gelten dieselben Regeln wie für diese Aktionen in der Oberfläche.

#### Scenario: Lauf für ein Repo
- **WHEN** ein Agent mit Stufe 1 einen Lauf für ein onboardetes Repo anstößt
- **THEN** reiht Renovate CE einen Job ein, oder die Meldung sagt, dass schon einer wartet oder läuft

### Requirement: Stufe 2 – Patch und Minor mergen
Mit Stufe 2 MUST ein Agent einen offenen Update-PR mit Update-Typ Patch oder Minor mergen können. Der Aufruf MUST Repo,
PR-Nummer und den erwarteten Head-Commit nennen. Es MUST dieselbe Live-Prüfung wie in der Oberfläche gelten. Für andere
Update-Typen MUST der Aufruf mit Stufe 2 abgelehnt werden, mit Hinweis auf Stufe 3.

#### Scenario: Grüner Patch-PR
- **WHEN** ein Agent mit Stufe 2 einen grünen Patch-PR mit aktuellem Head-Commit mergt
- **THEN** ist der PR gemergt, und die Antwort enthält den Link

#### Scenario: Major-PR mit Stufe 2
- **WHEN** ein Agent mit Stufe 2 einen Major-PR mergen will
- **THEN** wird nicht gemergt, und die Meldung nennt Stufe 3 als Voraussetzung

#### Scenario: Veralteter Head-Commit
- **WHEN** der genannte Head-Commit nicht mehr der aktuelle ist
- **THEN** wird nicht gemergt, und die Meldung sagt, dass sich der PR geändert hat

### Requirement: Stufe 3 – Eingreifen
Mit Stufe 3 MUST ein Agent zusätzlich können: Update-PRs jedes Typs mergen; den Sammel-Merge grüner Patch- und
Minor-PRs auslösen; einen Update-PR schließen; einen Lauf für alle Repos anstoßen; einen Onboarding-PR anlegen; den
Build-Check ausrollen; „eigene CI“ setzen und aufheben. Es MUST dieselben Regeln wie in der Oberfläche gelten.

#### Scenario: Sammel-Merge durch einen Agenten
- **WHEN** ein Agent mit Stufe 3 den Sammel-Merge auslöst
- **THEN** wählt das Dashboard die Kandidaten selbst nach den Regeln des Sammel-Merges, und die Antwort nennt gemergte und
  übersprungene PRs mit Grund

#### Scenario: Sicherheits-PR mergen
- **WHEN** ein Agent mit Stufe 3 einen grünen Sicherheits-PR mit aktuellem Head-Commit mergt
- **THEN** ist der PR gemergt

### Requirement: Nur bekannte Update-PRs und Repos
Werkzeuge, die auf einen PR wirken, MUST nur offene Update-PRs betreffen, die das Dashboard aus dem Abgleich kennt.
Werkzeuge mit Repo-Bezug MUST nur Repos betreffen, die das Dashboard führt. Ein unbekanntes Ziel MUST abgelehnt werden.

#### Scenario: Fremder PR
- **WHEN** ein Agent einen PR schließen will, der kein Update-PR von Renovate ist
- **THEN** wird nichts geändert, und die Meldung nennt das Ziel als unbekannt

### Requirement: Kennzeichnung der Werkzeuge
Jedes Werkzeug MUST seine Wirkung in der Beschreibung nennen und als lesend, ändernd oder einschneidend gekennzeichnet
sein: Stufe 0 lesend, Stufen 1 und 2 ändernd, Stufe 3 einschneidend. Die Beschreibung von „PR schließen“ MUST sagen, dass
Renovate diese Version danach nicht erneut vorschlägt.

#### Scenario: Einstufung in Paperclip
- **WHEN** Paperclip die Werkzeuge des Endpunkts einliest
- **THEN** sind die Werkzeuge der Stufe 0 als lesend und die der Stufe 3 als einschneidend gekennzeichnet

### Requirement: Protokoll und Rückmeldung für Agenten
Jeder ausgeführte Aufruf eines ändernden oder einschneidenden Werkzeugs MUST im AuditLog stehen, mit
`agent:<Name des Tokens>` als Auslöser und denselben Aktionsnamen wie in der Oberfläche. Die Antwort MUST das Ergebnis
auf Deutsch nennen, mit Link zu PR oder Job, oder den Fehler, ohne Token-Werte oder Rohantworten.

#### Scenario: Lauf durch einen Agenten
- **WHEN** der Agent mit dem Token „renovate-verwalter“ einen Lauf anstößt
- **THEN** steht im AuditLog ein Eintrag `job.trigger` mit Auslöser `agent:renovate-verwalter`

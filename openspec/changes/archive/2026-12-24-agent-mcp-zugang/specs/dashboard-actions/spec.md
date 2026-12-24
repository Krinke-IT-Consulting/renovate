# Spec Delta

## MODIFIED Requirements

### Requirement: Bestätigung, Protokoll und Rückmeldung
Jede Aktion MUST in der Oberfläche vor der Ausführung einen Bestätigungsdialog zeigen, der ihre Wirkung nennt, und MUST
dort nur über Formularanfragen derselben Herkunft auslösbar sein. Über den MCP-Endpunkt MUST eine Aktion nur mit gültigem
Agenten-Token auslösbar sein, ohne Dialog. Jede ausgeführte Aktion MUST im AuditLog mit Auslöser, Aktion, Ziel und
Zeitpunkt stehen. Danach MUST eine Meldung folgen, mit Link zum PR bzw. Job oder mit dem Fehler.

#### Scenario: Abgebrochene Bestätigung
- **WHEN** der Betreiber im Bestätigungsdialog „Abbrechen“ wählt
- **THEN** passiert nichts, und es entsteht kein AuditLog-Eintrag

#### Scenario: Aktion durch einen Agenten
- **WHEN** ein Agent über den MCP-Endpunkt einen Lauf anstößt
- **THEN** steht im AuditLog `agent:<Name des Tokens>` als Auslöser, und die Antwort an den Agenten nennt das Ergebnis

## ADDED Requirements

### Requirement: PR neu aufbauen lassen
Der Betreiber MUST für einen offenen Update-PR veranlassen können, dass Renovate ihn neu aufbaut. Das Dashboard setzt
dafür im PR-Text das Häkchen, mit dem Renovate einen Rebase bzw. Neuversuch anfordert. Ist es schon gesetzt oder fehlt
es im PR-Text, MUST nichts geändert werden, und die Meldung MUST das sagen. Die Aktion MUST im AuditLog stehen.

#### Scenario: Neu aufbauen
- **WHEN** der Betreiber für einen offenen Update-PR „Neu aufbauen“ bestätigt
- **THEN** ist das Häkchen im PR-Text gesetzt, und die Meldung verlinkt den PR

#### Scenario: Häkchen schon gesetzt
- **WHEN** das Häkchen bereits gesetzt ist
- **THEN** ändert das Dashboard den PR nicht, und die Meldung sagt, dass der Neuaufbau schon angefordert ist

### Requirement: PR schließen
Der Betreiber MUST einen offenen Update-PR schließen können, ohne ihn zu mergen. Der Bestätigungsdialog MUST sagen, dass
Renovate diese Version danach nicht erneut vorschlägt. Unmittelbar vor dem Schließen MUST das Dashboard live prüfen, dass
der PR noch offen ist. Danach MUST das Dashboard den PR sofort als geschlossen führen. Jeder Versuch MUST im AuditLog
stehen.

#### Scenario: Schließen
- **WHEN** der Betreiber für einen offenen Update-PR „Schließen“ bestätigt
- **THEN** ist der PR auf der Plattform geschlossen, das Dashboard zeigt ihn nicht mehr unter den offenen PRs, und die
  Meldung verlinkt ihn

#### Scenario: Inzwischen gemergt
- **WHEN** der PR zwischen Anzeige und Bestätigung gemergt wurde
- **THEN** wird nichts geändert, und die Meldung nennt den neuen Stand

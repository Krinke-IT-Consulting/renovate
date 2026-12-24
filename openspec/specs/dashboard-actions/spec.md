# dashboard-actions Specification

## Purpose

Aktionen aus dem Dashboard heraus: Renovate-Läufe anstoßen und Repos per PR onboarden. Jede Aktion
ist bestätigt, nachvollziehbar protokolliert und hinterlässt einen Link.

## Requirements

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

### Requirement: Renovate-Lauf anstoßen
Der Betreiber MUST einen Lauf für ein einzelnes Repo und für alle onboardeten, nicht archivierten
Repos anstoßen können. Das Dashboard reiht dafür je Repo einen Job über die interne API von
Renovate CE ein. Ist für ein Repo schon ein Job wartend oder laufend, MUST kein zweiter entstehen.

#### Scenario: Lauf für ein Repo
- **WHEN** der Betreiber für smoking-tracker „Lauf starten“ bestätigt
- **THEN** reiht Renovate CE einen Job ein, und die Meldung verweist auf die Job-Ansicht des Repos

#### Scenario: Lauf für alle Repos
- **WHEN** der Betreiber „Alle Repos laufen lassen“ bestätigt
- **THEN** wird für jedes onboardete, nicht archivierte Repo genau ein Job eingereiht, und die
  Meldung nennt die Anzahl

### Requirement: Onboarding-PR
Für ein nicht onboardetes Repo MUST das Dashboard genau einen Onboarding-PR anlegen können. Existiert
schon ein offener Onboarding-PR oder eine Renovate-Konfiguration, MUST kein zweiter entstehen. Der
PR-Text MUST erklären, was der PR bewirkt und welche Eingaben des Build-Checks das Repo eventuell
braucht. Jede Ausführung MUST als RolloutAction mit Status und PR-Link gespeichert werden.

#### Scenario: Onboarding per Klick
- **WHEN** der Betreiber für ein nicht onboardetes Repo „Onboarding-PR anlegen“ bestätigt
- **THEN** entsteht ein PR mit beiden Dateien, das Repo hat den Status `pr_open`, und die Meldung
  verlinkt den PR

#### Scenario: Wiederholter Klick
- **WHEN** für dasselbe Repo bereits ein offener Onboarding-PR existiert
- **THEN** entsteht kein zweiter PR, und die Meldung verlinkt den vorhandenen

#### Scenario: Fehlende Rechte
- **WHEN** die GitHub App im Repo keine Schreibrechte auf Workflows hat
- **THEN** schlägt die Aktion mit einer verständlichen Meldung fehl, die RolloutAction trägt den
  Fehler, und im Repo bleibt kein halbfertiger Branch zurück

#### Scenario: Inhalt des Onboarding-PR
- **WHEN** das Dashboard einen Onboarding-PR anlegt
- **THEN** enthält er die `renovate.json` und die Build-Check-Aufrufdatei aus den Vorlagen unter
  `templates/` dieses Repos, Stand Default-Branch

### Requirement: Build-Check nachträglich ausrollen
Für ein onboardetes Repo mit Build-Check-Status `missing` MUST das Dashboard einen PR anlegen
können, der nur die Build-Check-Aufrufdatei hinzufügt. Für diesen PR gelten dieselben Regeln wie
für den Onboarding-PR. Der Betreiber MUST ein Repo stattdessen als „eigene CI“ markieren und diese
Markierung wieder aufheben können.

#### Scenario: Rollout
- **WHEN** der Betreiber für ein onboardetes Repo ohne Build-Check den Rollout bestätigt
- **THEN** entsteht ein PR mit der Aufrufdatei, und der Build-Check-Status ist `pr_open`

### Requirement: Automatisches Onboarding
Je Owner MUST ein Schalter festlegen, ob neu entdeckte Repos automatisch einen Onboarding-PR
erhalten. Der Schalter MUST standardmäßig aus sein. Ist er an, MUST der Abgleich für jedes neu
entdeckte, nicht archivierte Repo ohne Renovate-Konfiguration genau einmal einen Onboarding-PR
anlegen, mit `auto` als Auslöser im AuditLog. Repos, die vor dem Einschalten bekannt waren, MUST
NOT automatisch einen PR erhalten.

#### Scenario: Neues Repo bei eingeschaltetem Schalter
- **WHEN** der Schalter für `Hiwamashi` an ist und dort ein neues Repo in die Installation kommt
- **THEN** erhält es beim nächsten Abgleich einen Onboarding-PR

#### Scenario: Geschlossener Onboarding-PR
- **WHEN** der Betreiber einen automatisch angelegten Onboarding-PR ungemergt schließt
- **THEN** legt das Dashboard für dieses Repo keinen neuen automatisch an

### Requirement: PR im Dashboard mergen
Der Betreiber MUST einen offenen Renovate-PR mit grüner CI im Dashboard mergen können. Unmittelbar
vor dem Merge MUST das Dashboard live auf der Plattform prüfen: PR offen, Head-Commit wie beim Klick,
CI dieses Commits grün, PR konfliktfrei. Ist eine Bedingung nicht erfüllt, MUST NOT gemergt werden.
Jeder Merge-Versuch MUST im AuditLog stehen, auch ein abgelehnter.

#### Scenario: Grüner PR
- **WHEN** der Betreiber für einen offenen PR mit grüner CI „Mergen“ bestätigt
- **THEN** ist der PR gemergt, das Dashboard zeigt ihn sofort als gemergt, und die Meldung verlinkt
  den PR

#### Scenario: Neuer Commit seit dem Klick
- **WHEN** Renovate den PR zwischen Anzeige und Bestätigung neu gebaut hat
- **THEN** wird nicht gemergt, und die Meldung sagt, dass sich der PR geändert hat

#### Scenario: CI inzwischen rot oder laufend
- **WHEN** die Live-Prüfung ergibt, dass die CI des aktuellen Commits nicht grün ist
- **THEN** wird nicht gemergt, und die Meldung nennt den CI-Status

#### Scenario: Konflikt
- **WHEN** der PR Konflikte mit dem Ziel-Branch hat
- **THEN** wird nicht gemergt, und die Meldung nennt den Konflikt

#### Scenario: Grund bei verweigertem Merge
- **WHEN** das Dashboard wegen einer nicht erfüllten Bedingung nicht mergt
- **THEN** nennt die Meldung den Grund

#### Scenario: PR ohne CI
- **WHEN** ein PR keine CI hat
- **THEN** gilt er nicht als grün, und es wird nicht gemergt

#### Scenario: Plattform lehnt den Merge ab
- **WHEN** die Plattform den Merge ablehnt, etwa wegen Branch-Schutzregeln
- **THEN** sagt die Meldung das, und das Dashboard umgeht die Branch-Schutzregeln nicht

#### Scenario: Abgelehnter Merge-Versuch im AuditLog
- **WHEN** ein Merge-Versuch abgelehnt wird
- **THEN** steht er trotzdem im AuditLog

### Requirement: Merge-Methode wie im Repo erlaubt
Das Dashboard MUST die Merge-Methode verwenden, die das Repo erlaubt. Bevorzugt wird Squash, dann
Merge-Commit, dann Rebase. Der Bestätigungsdialog MUST die Methode nennen. Hat sich die erlaubte
Methode seit der Anzeige geändert, MUST die Live-Prüfung die aktuelle Einstellung verwenden.
Erlaubt das Repo keine dieser Methoden, MUST NOT gemergt werden.

#### Scenario: Squash erlaubt
- **WHEN** das Repo Squash und Merge-Commit erlaubt
- **THEN** nennt der Dialog „Squash“, und der PR wird per Squash gemergt

#### Scenario: Nur Merge-Commit
- **WHEN** das Repo nur Merge-Commits erlaubt
- **THEN** nennt der Dialog „Merge-Commit“, und so wird gemergt

### Requirement: Sammel-Merge grüner Patch- und Minor-PRs
Der Betreiber MUST alle offenen PRs mit Update-Typ Patch oder Minor und grüner CI in einem Schritt
mergen können, je Auslösung höchstens 20. Jeder PR durchläuft dieselbe Live-Prüfung wie beim
Einzel-Merge; ein PR, der sie nicht besteht, wird übersprungen. Der Sammel-Merge MUST einen
AuditLog-Eintrag erhalten, dazu jeder einzelne Merge-Versuch einen eigenen.

#### Scenario: Gemischte Lage
- **WHEN** drei grüne Patch-PRs offen sind und einer davon seit der Anzeige einen neuen Commit hat
- **THEN** werden zwei gemergt, einer wird mit Grund übersprungen, und die Meldung nennt beides

#### Scenario: Ausgenommene Typen
- **WHEN** ein grüner Sicherheits-PR und ein grüner Major-PR offen sind
- **THEN** erfasst der Sammel-Merge keinen von beiden

#### Scenario: Ausgenommene PR-Arten
- **WHEN** offene PRs Sicherheits-, Major-, Digest- oder Lockfile-PRs sind
- **THEN** sind sie vom Sammel-Merge ausgenommen

#### Scenario: Höchstzahl je Auslösung
- **WHEN** mehr als 20 PRs für den Sammel-Merge in Frage kommen
- **THEN** werden je Auslösung höchstens 20 gemergt

#### Scenario: Bestätigungsdialog
- **WHEN** der Betreiber den Sammel-Merge auslöst
- **THEN** nennt der Bestätigungsdialog die Anzahl der PRs und Repos

#### Scenario: Übersprungener PR
- **WHEN** ein PR die Live-Prüfung nicht besteht
- **THEN** wird er übersprungen, und die übrigen werden weiter verarbeitet

#### Scenario: Meldung nach dem Sammel-Merge
- **WHEN** der Sammel-Merge abgeschlossen ist
- **THEN** nennt die Meldung die Zahl der gemergten und der übersprungenen PRs, mit Grund je
  übersprungenem PR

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

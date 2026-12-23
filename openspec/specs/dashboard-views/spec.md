# dashboard-views Specification

## Purpose

Die Ansichten der „Krinke-IT - Update Zentrale“: ein Lagebericht als Einstieg und Listen für Repos,
Pull Requests, Jobs und Probleme, damit kein Repo einzeln geöffnet werden muss, um seinen Stand zu
kennen.

## Requirements

### Requirement: Lagebericht als Übersicht
Die Startseite MUST oben einen Lagebericht in ganzen deutschen Sätzen zeigen, der aus festen
Textbausteinen entsteht, nicht frei formuliert. Jede Zahl darin MUST auf die passend gefilterte Liste
verlinken. Darunter MUST sie die offenen Aufgaben als nummerierte Schritte in fester Reihenfolge
zeigen, daneben Kennzahlen und ein Raster mit einer Kachel pro Repo.

#### Scenario: Zwei Sicherheitsupdates offen
- **WHEN** in seatmagic und lector je ein Sicherheitsupdate offen ist
- **THEN** nennt der Lagebericht „2 Sicherheitsupdates“, die Zahl führt zur gefilterten PR-Liste,
  und Schritt 1 zeigt beide PRs

#### Scenario: Alles erledigt
- **WHEN** es keine offenen Schritte gibt
- **THEN** lautet der Lagebericht „Alles aktuell.“, ergänzt um den nächsten geplanten Lauf, sofern
  bekannt

#### Scenario: Erster Start
- **WHEN** noch kein Repo onboardet ist und es keinen Lauf gibt
- **THEN** führt der Lagebericht zum Onboarding

#### Scenario: Reihenfolge der Schritte
- **WHEN** die Startseite die offenen Aufgaben zeigt
- **THEN** stehen die Schritte in dieser festen Reihenfolge: 1. Sicherheitsupdates, 2. rote Builds und
  fehlgeschlagene Läufe, 3. Major-Updates zur Freigabe, 4. nicht onboardete Repos, 5. hängende PRs

#### Scenario: Inhalt eines Schritts
- **WHEN** ein Schritt angezeigt wird
- **THEN** zeigt er Typ, Repo, Detail (etwa Paket, Versionssprung, CI-Status, Alter) und genau eine
  Hauptaktion

#### Scenario: Erledigter Schritt
- **WHEN** ein Schritt erledigt wird
- **THEN** bleibt er als abgehakt stehen, bis die Seite neu geladen wird

#### Scenario: Viele Einträge in einer Gruppe
- **WHEN** eine Gruppe viele Einträge hat
- **THEN** zeigt die Liste die ersten und den Rest über „weitere X anzeigen“

#### Scenario: Kachel anklicken
- **WHEN** der Betreiber im Raster auf die Kachel eines Repos klickt
- **THEN** filtert die Seite die Schritte auf dieses Repo

### Requirement: Listen für Repos, Pull Requests, Jobs und Probleme
Das Dashboard MUST die Ansichten Repos, Repo-Detail, Pull Requests, Jobs und Probleme bieten, jede
sortier-, filter- und durchsuchbar. Filter MUST in der Adresse stehen, damit Links aus dem
Lagebericht die gefilterte Ansicht öffnen. Links zu GitHub MUST auf den PR, das Repo oder das
Dependency-Dashboard-Issue zeigen.

#### Scenario: Gefilterte PR-Liste per Link
- **WHEN** der Betreiber im Lagebericht auf die Zahl der Major-Updates klickt
- **THEN** öffnet sich die PR-Liste mit dem Filter „Major“, und die Adresse enthält ihn

#### Scenario: Log-Auszug
- **WHEN** der Betreiber einen fehlgeschlagenen Job aufklappt
- **THEN** sieht er den Log-Auszug und kann ihn mit einem Klick kopieren

#### Scenario: Inhalt und Filter der Ansichten
- **WHEN** der Betreiber die Ansichten öffnet
- **THEN** zeigt Repos: Owner, Onboarding-Status, Build-Check-Status, letzter Lauf mit Ergebnis,
  offene PRs und Sicherheitsupdates, filterbar nach Owner, Status und Problem vorhanden
- **AND** zeigt Repo-Detail: Kopf mit Status und Links, offene PRs, Jobs, Probleme und
  Rollout-Aktionen, ohne Filter
- **AND** zeigt Pull Requests: alle offenen Renovate-PRs aller Repos, filterbar nach Repo,
  Update-Typ, CI-Status und Automerge
- **AND** zeigt Jobs: Jobs aller Repos mit Auslöser, Status und Dauer, Log-Auszug aufklappbar und
  kopierbar, filterbar nach Repo und Status
- **AND** zeigt Probleme: offene Probleme, umschaltbar auf behobene, filterbar nach Repo und Art

### Requirement: Zustände jeder Ansicht
Jede Ansicht MUST einen Lade-, Leer- und Fehlerzustand haben. Beim Laden MUST ein Platzhalter in
der Form des Inhalts erscheinen, kein Ladekreisel. Ein Leerzustand MUST sagen, warum nichts da ist
und was als Nächstes passiert.

#### Scenario: Noch kein Lauf
- **WHEN** ein Repo noch keinen Job hat
- **THEN** zeigt seine Job-Liste „Noch kein Lauf“ statt einer leeren Tabelle

### Requirement: Gestaltung und Zugänglichkeit
Die Oberfläche MUST deutsch sein, den Betreiber mit „Sie“ ansprechen und nur einen hellen Modus
haben. Sie MUST der Gestaltung von krinke.me folgen (Palette, Montserrat und Inter, Logo
unverändert) und auf Desktop und Mobil bedienbar sein. Touch-Ziele MUST mindestens 44 × 44 px groß
sein. Ein Status MUST NOT allein über Farbe vermittelt werden.

#### Scenario: Status ohne Farbe
- **WHEN** ein Repo rote CI hat
- **THEN** trägt seine Kachel zusätzlich einen Text oder ein Symbol für den Zustand

#### Scenario: Mobil
- **WHEN** der Betreiber die PR-Liste auf einem Telefon öffnet
- **THEN** erscheinen die PRs als Karten, ohne waagerechtes Scrollen der Seite

#### Scenario: Mobile Darstellung
- **WHEN** die Oberfläche auf Mobil genutzt wird
- **THEN** werden Tabellen zu Karten, und alle Aktionen bleiben erreichbar

#### Scenario: Bedienung per Tastatur
- **WHEN** der Betreiber die Oberfläche per Tastatur bedient
- **THEN** ist sie vollständig bedienbar und hat sichtbare Fokusstile und einen Skip-Link
- **AND** sie beachtet `prefers-reduced-motion`

### Requirement: Mergen in den Ansichten anbieten
Für einen offenen PR mit grüner CI MUST das Dashboard das Mergen dort anbieten, wo der PR erscheint.
Ist die CI nicht grün, MUST an dieser Stelle der Link zum PR auf der Plattform stehen und kein
Merge-Knopf. Die Seite Pull Requests MUST den Sammel-Merge mit der Zahl der erfassten PRs anbieten,
sofern mindestens ein PR dafür in Frage kommt. Auf Mobil MUST jede Merge-Aktion erreichbar sein.

#### Scenario: Grünes Sicherheitsupdate im Lagebericht
- **WHEN** ein Sicherheitsupdate mit grüner CI offen ist
- **THEN** ist die Hauptaktion des Schritts „Mergen“ mit Bestätigung, nicht der Link zur Plattform

#### Scenario: Rote CI
- **WHEN** ein PR rote CI hat
- **THEN** zeigt die PR-Liste keinen Merge-Knopf für ihn, sondern den Link zum PR

#### Scenario: Nichts für den Sammel-Merge
- **WHEN** kein offener grüner Patch- oder Minor-PR existiert
- **THEN** zeigt die Seite Pull Requests keinen Knopf für den Sammel-Merge

#### Scenario: Orte des Merge-Angebots
- **WHEN** ein offener PR mit grüner CI erscheint
- **THEN** bietet das Dashboard das Mergen in der PR-Liste und in der PR-Liste des Repo-Details an
- **AND** als Hauptaktion des Lagebericht-Schritts bei Sicherheitsupdates und Major-Updates

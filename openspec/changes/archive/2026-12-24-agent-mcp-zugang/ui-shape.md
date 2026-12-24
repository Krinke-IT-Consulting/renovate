# UI-Shape: Seite „Agenten-Zugänge“ (Task 5.1)

Ergebnis von `/impeccable shape` ohne Rückfragen (kein Nutzer erreichbar). Annahmen sind als solche markiert. Grundlage:
PRODUCT.md, DESIGN.md, Spec `agent-access` (Anforderungen „Agenten-Tokens anlegen“, „widerrufen und ablaufen lassen“).

## Job und Zielgruppe
- Modus: **Operate**. Nutzer ist allein der Betreiber, am Desktop, selten (ein Zugang pro Agent, einmalig) und mit hoher
  Sorgfaltspflicht: Der Wert ist ein Geheimnis, ein zu mächtiges Token ist teuer.
- Aufgabe: einen Zugang mit passender Stufe und Laufzeit anlegen, den Wert genau einmal sichern, später Zugänge
  überblicken und einen widerrufen.

## Aufbau (eine Spalte, `max-w-7xl` wie alle Seiten)
1. **Seitenkopf** „Agenten-Zugänge“, Beschreibung: Anzahl aktiver Zugänge und Hinweis, dass der Wert nur einmal erscheint.
2. **Karte „Neuen Zugang anlegen“** (Papier, `shadow-karte`, kein Rand). Felder: Name, Stufe (Radiogruppe mit je einer
   Erklärung), Gültigkeit (Radiogruppe 30 / 90 / 365 Tage / unbegrenzt, Vorgabe 90). Eine Hauptaktion „Zugang anlegen“
   in Olive; sie öffnet den Bestätigungsdialog (Ein-Signal-Regel).
3. **Einmalige Anzeige** erscheint in derselben Karte direkt über dem Formular, sobald angelegt wurde: Titel, Satz
   „nur jetzt sichtbar“, der Wert in Monospace (Daten) mit `select-all`, Knopf „Wert kopieren“ (Hauptaktion dieser
   Anzeige, Olive; die Anlegen-Aktion tritt zurück, weil das Formular geleert ist) und ruhiger Knopf „Fertig“. Fokus
   springt auf die Überschrift der Anzeige, die Region meldet sich per `role="status"`. Der Wert lebt nur im
   Komponentenzustand: Neuladen, „Fertig“ oder Seitenwechsel verwerfen ihn.
4. **Liste** der Zugänge (DataTable; unter 768 px Karten). Spalten: Name, Stufe, Kennung (Präfix, Monospace),
   Läuft ab („läuft nicht ab“ bei unbegrenzt), Zuletzt genutzt („noch nie“), Status, Aktion „Widerrufen“ (ruhig, nur bei
   aktiven Zugängen). Reihenfolge: aktive zuerst, dann nach Anlage absteigend.
5. **Leerzustand**: „Noch kein Zugang angelegt.“ mit Erklärung, wofür Zugänge da sind.

## Entscheidungen (ohne Rückfrage getroffen)
- **Standardstufe 0 (Lesen)**: geringstes Recht als Vorgabe; wer mehr will, wählt es bewusst. Annahme, die Spec nennt
  keine Vorgabe für die Stufe.
- **Stufe als Radiogruppe mit Erklärtext statt Auswahlfeld**: Die Folgen jeder Stufe müssen beim Wählen lesbar sein.
  Texte: 0 „Lesen: Übersicht, Repos, PRs, Probleme und Jobs ansehen.“ / 1 „Anstoßen: zusätzlich Renovate-Lauf für ein
  Repo anstoßen und PRs neu aufbauen.“ / 2 „Mergen: zusätzlich Patch- und Minor-PRs mergen.“ / 3 „Eingreifen:
  zusätzlich Major-PRs mergen, PRs schließen, alle Repos anstoßen, Onboarding und Build-Check ausrollen.“
- **Gültigkeit als Radiogruppe (vier Optionen)**: wenige Werte, alle sichtbar; „unbegrenzt“ trägt eine Warnzeile
  (Dreieck, Bernstein) direkt an der Option, nicht erst im Dialog (der Dialog nennt es zusätzlich ausdrücklich).
- **Bestätigungsdialog beim Anlegen** (Spec: „MUST bestätigt werden“) nennt Name, Stufe und Ablaufdatum bzw. „läuft nie
  ab“. Bei „unbegrenzt“ ein eigener Satz: Der Zugang gilt, bis Sie ihn widerrufen.
- **Widerruf mit Dialog**: „Der Zugang wird sofort gesperrt. Die nächste Anfrage wird abgelehnt. Das lässt sich nicht
  rückgängig machen.“ Das Ergebnis steht dauerhaft in einer `ActionResult`-Region (der Knopf verschwindet).
- **Widerrufene und abgelaufene Zugänge bleiben in der Liste** (Status mit Symbol und Text: Haken „Aktiv“, Dreieck
  „Abgelaufen“, Strich „Widerrufen“).
- **Fehler** (Name vergeben, Name ungültig) als Statuszeile mit `role="alert"`, kein roter Rand.
- **Nav-Eintrag** „Agenten“ (kurz genug für die Kopfleiste), Seitentitel „Agenten-Zugänge“.
- Namensregel: Buchstaben, Ziffern, Leerzeichen, Punkt, Unterstrich, Bindestrich, höchstens 64 Zeichen. Der Name steht
  als `agent:<name>` im AuditLog, daher keine Steuerzeichen.

## Zustände und Bereiche
- Leer, 1 bis etwa 10 Zugänge (realistisch: eine Handvoll), viele widerrufene. Kein Paging nötig.
- Laden (`loading.tsx`), Fehler (`error.tsx`), Dialog offen, Aktion läuft (`aria-disabled`), Fehler, Erfolg.
- Mobil (375 px): Karten, Radiogruppen untereinander, Wert bricht um (`break-all`), Knöpfe 44 px und volle Breite.

## Anti-Ziele
- Kein Eyebrow, keine Kennzahlenkacheln, keine Farbe als einziges Statusmerkmal, keine Hex-Werte, kein zweiter olivfarbener
  Knopf neben der Hauptaktion, kein Wert in der Adresse, in Logs oder im Seitenquelltext nach dem Neuladen.

## Offene Entscheidungen
- Keine, die den Bau blockieren. Ob später Stufe oder Ablauf eines bestehenden Zugangs änderbar sein sollen, ist nicht
  Teil des Changes (Spec kennt nur Anlegen und Widerrufen).

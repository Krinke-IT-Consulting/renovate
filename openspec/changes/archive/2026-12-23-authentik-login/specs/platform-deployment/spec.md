# Spec Delta

## MODIFIED Requirements

### Requirement: Ein Stack mit allen Diensten
Die Plattform MUST als ein einziger Stack betrieben werden. Er enthält Renovate CE, Postgres, den Authentik-Outpost
und das Dashboard als geschützten Oberflächen-Dienst. Alle Dienste MUST nach einem Neustart des Servers ohne
Eingriff wieder starten, und jeder Dienst MUST einen Gesundheitszustand melden. Der Outpost MUST seinen Token als
Laufzeit-Variable aus der Umgebung erhalten und im Stack unter einem eindeutigen Dienstnamen laufen, der im
geteilten Proxy-Netz nicht mit Diensten anderer Stacks kollidiert.

#### Scenario: Neustart des Servers
- **WHEN** der Server neu startet
- **THEN** laufen alle vier Dienste danach wieder und melden sich als gesund

#### Scenario: Token fehlt
- **WHEN** `AUTHENTIK_OUTPOST_TOKEN` nicht gesetzt ist
- **THEN** startet der Outpost nicht, die Oberfläche bleibt gesperrt, und `/webhook` bleibt erreichbar

## ADDED Requirements

### Requirement: Images gepinnt, von Renovate gepflegt, Outpost folgt dem Server
Alle Basis-Images des Stacks MUST auf eine konkrete Version gepinnt sein. Renovate MUST sie über die repo-eigene
Konfiguration aktuell halten. Das Image des Outposts MUST dieselbe Version wie der Authentik-Server haben; ein
Versionssprung des Outposts MUST erst nach dem Update des Servers übernommen werden.

#### Scenario: Neue Outpost-Version
- **WHEN** eine neue Version von `ghcr.io/goauthentik/proxy` erscheint
- **THEN** erstellt Renovate in diesem Repo einen PR, der die Version in der Compose-Datei anhebt, und der Betreiber
  mergt ihn erst, wenn der Authentik-Server dieselbe Version betreibt

## REMOVED Requirements

### Requirement: Images gepinnt und von Renovate gepflegt
**Reason**: Das Szenario „Neue Authelia-Version" entfällt mit dem Dienst; die Anforderung kommt um die Bindung des
Outpost-Images an die Server-Version erweitert unter neuem Namen wieder.
**Migration**: Ersetzt durch „Images gepinnt, von Renovate gepflegt, Outpost folgt dem Server".

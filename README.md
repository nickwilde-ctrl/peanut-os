# PEANUT OS

Cockpit-Oberfläche für den VW T3 auf einem iPad mini 2 (iOS 12, 1024 × 768 quer).
Läuft als Vollbild-Web-App vom Home-Bildschirm und funktioniert nach dem ersten Öffnen offline.

Alle Inhalte (Karte, Musik, Ankunft) sind zurzeit Beispieldaten.

## T3 Hub in PEANUT

Der Menüpunkt „T3 Hub“ enthält eine für das alte iPad (iOS 12) übersetzte Kopie der App
[T3 Hub](https://github.com/nickwilde-ctrl/t3-hub). Das Original wird nicht verändert.
Nach einem Update von T3 Hub die Kopie neu bauen:

```sh
bash tools/build-hub.sh
```

Danach `VERSION` in `sw.js` erhöhen und hochladen.

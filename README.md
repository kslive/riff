# Cove

One workspace for coding agents across Macs and Android. Private design preview, with synthetic projects, users and activity.

[Product and workflows · RU](docs/product.ru.md) · [Engineering proposal · RU](docs/engineering.ru.md)

![Studio](docs/screens/studio.png)

### Try the designs

Use Node.js 22+ and run `npm ci --ignore-scripts` followed by `npm run build`. Open `out/design.html` locally. All fonts, icons, scripts and illustration are embedded. The demo needs no account or network. A opens the current conversation and B opens the cross-host board. Switch screen sizes from the top strip. The strip only exists in the design preview.

Try answering the two open questions, switching between hosts, opening a result, expanding a tool to full screen and returning to a draft. The gallery, sample terminal and agent conversations in the preview are simulated.

![Board](docs/screens/board.png)

| Fold | Tablet |
|---|---|
| ![Fold](docs/screens/fold.png) | ![Tablet and sample device](docs/screens/tablet.png) |

[Cover screen](docs/screens/phone.png) · [Question](docs/screens/phone-progress.png) · [Terminal](docs/screens/terminal.png) · [Full-screen viewer](docs/screens/viewer.png)

### Distribution

No public license selected yet. Before publication choose the project license and check third-party notices. The build embeds notices for Geist, Lucide and xterm.js in the HTML and produces `out/NOTICE.txt`.

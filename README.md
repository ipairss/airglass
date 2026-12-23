![Airglass, a glass interface for Spotify](assets/banner.jpg)

# Airglass

A whole new interface for Spotify on Windows, made of glass that really bends the light behind it. Spotify keeps
playing your music and keeps your library; Airglass draws everything else. It is a free
[Spicetify](https://spicetify.app) extension.

[Install](#install) · [Shortcuts](#shortcuts) · [Good to know](#good-to-know) · [For developers](#for-developers)

![The Airglass home page](assets/home.jpg)

## Lyrics that move with the song

Words light up as they are sung, the lines around them blur away, and a second singer gets their own side.

![Now Playing with animated lyrics](assets/lyrics.jpg)

## Mini player

Stays on top of your other windows. Open the lyrics button and it grows to show them.

![The mini player, small and with lyrics](assets/mini.jpg)

## Plugin store built in

Browse, install and remove extensions, themes and snippets from the Spicetify Marketplace without leaving Airglass.

![The plugin store](assets/store.jpg)

## Glass the way you like it

Refraction, thickness, color fringes, blur, tint and edge light each have a slider, with four presets from
Performance to Liquid Glass Extreme. The background can be the album cover, the song's looping video or flowing
colors. A Gaming Mode switches the effects off.

![The settings page](assets/settings.jpg)

## Light mode too

Dark or light, with the accent color of your choice or one taken from the cover.

![Airglass in light mode](assets/light.jpg)

## Your whole library

Playlists, albums, artists, liked songs, search and a command palette on Ctrl+K.

![An artist page](assets/artist.jpg)

The pictures show invented songs, artists and plugins.

## What you need

- Windows 10 or 11 (macOS and Linux are not supported yet)
- The desktop version of Spotify with [Spicetify](https://spicetify.app) and its Marketplace
- A graphics card or chip with WebGL 2

Tested on Windows 10 with Spotify 1.3.14 and Spicetify 2.46.7.

## Install

**From the Marketplace:** open the Marketplace in Spotify, search the extensions for **Airglass** and install it.

**By hand:** click **Code > Download ZIP** on this page, unpack it, open PowerShell in that folder and run the line
below. It restarts Spotify.

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Run it again after a Spotify update. `remove.ps1` uninstalls Airglass the same way.

To switch Airglass off for a while, use **Plugins > Installed**, your profile menu, or Ctrl+Alt+P.

## Shortcuts

| Keys | What they do |
|---|---|
| Ctrl+Alt+P | Turn Airglass off and on |
| Ctrl+K | Command palette |
| Ctrl+F or Ctrl+L | Search |
| Ctrl+M | Mini player |
| Ctrl+S | Shuffle |
| Ctrl+R | Repeat |
| Ctrl+Left, Ctrl+Right | Previous song, next song |
| Ctrl+Up, Ctrl+Down | Louder, quieter |
| Space | Play or pause |
| F11 | Full screen |
| Ctrl+, | Settings |

## Good to know

- Other extensions and snippets that change how Spotify looks have no visible effect while Airglass is on. Buttons
  that extensions add appear under Plugins > Installed. Themes from the store also color Airglass.
- Podcasts, downloads and account pages are only in Spotify's normal interface.
- Lyrics with word timing need the [Spicy Lyrics](https://github.com/Spikerko/spicy-lyrics) extension. Without it,
  Airglass uses Spotify's own lyrics. If Spotify has none, it sends the song's title, artist, album and length to
  [LRCLIB](https://lrclib.net). You can turn lyrics off in the settings.
- The plugin store loads its lists from GitHub. Airglass collects nothing about you.

## For developers

`src` holds the source in load order and `build.ps1` joins it into `dist/airglass.js`. `test/index.html` is an offline
version with invented songs (`?live` uses the real plugin lists), and `test/checks.js` holds its automatic checks.
Run `build.ps1` first, then serve the folder with any local web server.

## License

[MIT](LICENSE). Airglass is an independent project. It is not made or endorsed by Spotify or Spicetify.

# Third-party notices

Atlas Dashboard includes code derived from Paperclip. Its original MIT notice appears in [LICENSE](LICENSE).

The bundled Rajdhani SemiBold font is by Indian Type Foundry. Its SIL Open Font License 1.1 and copyright notice travel with the font. See `public/fonts/rajdhani/OFL.txt` in the source or `dist/web/fonts/rajdhani/OFL.txt` in the Linux archive.

Desktop installers include Electron 45.7.0. Electron and Chromium notices ship beside the executable in `LICENSE` and `LICENSES.chromium.html`. The app code, artwork and font notices are under `resources/app`. The Windows installer uses NSIS.

The application bundle contains the following libraries. The build collects their license texts directly from the installed packages in `dist/NOTICES.txt`.

| Library | Version | License |
| --- | --- | --- |
| @tanstack/query-core and @tanstack/react-query | 5.108.7 | MIT |
| lucide-react | 0.574.0 | ISC and MIT for Feather portions |
| react and react-dom | 19.3.1 | MIT |
| scheduler | 0.28.0 | MIT |
| zod | 4.6.7 | MIT |

The source archive includes a lockfile. Build tools and installed dependency directories are excluded. When updating dependencies, check the generated notices against this list.

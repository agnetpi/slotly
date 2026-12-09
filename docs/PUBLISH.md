# Как опубликовать SLOTLY на GitHub: сайт, веб-версия и APK

Всё собирается на серверах GitHub. На компьютере нужен только git, Android Studio не нужен.

## Что получится

| Адрес | Что там |
|---|---|
| `https://agnetpi.github.io/slotly/` | сайт-витрина SLOTLY (папка `site/`): описание, скриншоты, QR-коды |
| `https://agnetpi.github.io/slotly/app/` | веб-версия приложения (PWA) |
| `https://github.com/agnetpi/slotly/releases/latest/download/SLOTLY.apk` | последний APK, постоянная ссылка для QR-кода |
| `https://agnetpi.github.io/slotly/manifest.json` | манифест обновлений: по нему SLOTLY узнаёт о новых версиях |

QR-коды в `site/img/` ведут именно на эти адреса: `qr-site.png` — на сайт, `qr-app.png` — на веб-версию,
`qr-apk.png` — на скачивание APK. Если репозиторий переименуют или перенесут, QR-коды нужно сгенерировать заново.

## Шаги

1. **Создать репозиторий** на github.com/new: владелец `agnetpi`, имя **`slotly`**, Public, без README.
   Имя важно: на `agnetpi/slotly` настроены все ссылки, сайт и QR-коды.
   ```bash
   cd slotly-main
   git init -b main && git add -A && git commit -m "SLOTLY 2.0.0"
   git remote add origin https://github.com/agnetpi/slotly.git
   git push -u origin main
   ```
2. **Включить Pages:** Settings → Pages → Build and deployment → Source: **GitHub Actions** (если ещё не включено).
   После пуша сценарий «Сайт (GitHub Pages)» соберёт сайт за 2–3 минуты.
3. **Ключ подписи — обязательно.** Без него каждый APK подписан новым случайным ключом, и обновление не ставится поверх прошлой версии.
   Секрет `ANDROID_DEBUG_KEYSTORE` (Settings → Secrets and variables → Actions → New repository secret) = base64 файла debug.keystore.
   Если ключа ещё нет, его можно взять с компьютера, где собирались прошлые версии: на компьютере, где собирались прошлые APK,
   выполнить `base64 -w0 ~/.android/debug.keystore`, а результат сохранить в Settings → Secrets and variables → Actions →
   New repository secret, имя `ANDROID_DEBUG_KEYSTORE`. Без этого APK соберётся, но поставится только после удаления Parkly.
4. **Выпустить APK:** в репозитории **Releases → Draft a new release** (создать выпуск) → **Choose a tag** → впишите `v2.0.0`
   → **Create new tag** → заголовок `SLOTLY 2.0.0`, описание можно скопировать из `RELEASE_NOTES.md` → **Publish release**.
   Сценарий «APK (Android)» соберёт APK, прикрепит к выпуску файлы `SLOTLY-2.0.0.apk` и `SLOTLY.apk`, обновит
   `public/manifest.json` и пересоберёт сайт. После этого QR-код APK начинает скачивать файл.
   Проверочная сборка без релиза: Actions → «APK (Android)» → Run workflow, APK будет в артефактах запуска.

## Следующие версии

Поднять `versionCode` и `versionName` в `release.config.json`, описать изменения в `RELEASE_NOTES.md`,
закоммитить и поставить тег `vX.Y.Z`.

## Если что-то не собралось

- Ошибка в `npm install`: проверьте, что в `package.json` есть пакеты `@fontsource/fredoka`, `poppins` и `nunito`.
  После первой удачной сборки можно выполнить `npm install` у себя и закоммитить `package-lock.json`.
- Тесты сервера требуют Node 22.18+ (в GitHub стоит Node 22, это подходит).
- Сайт открывается без стилей: в Settings → Pages источником должен быть выбран **GitHub Actions**, а не ветка.

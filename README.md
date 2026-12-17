# YouTrack for OpenChamber Desktop

An unofficial, MIT-licensed native tracker for OpenChamber Desktop 2.10.1+. Search and link issues, filter by project, sprint or people, change states, and post comments. No separate daemon or API key file is required.

**Install:** download `openchamber-youtrack-tracker.zip` from [Releases](https://github.com/destroyandromeda/openchamber-youtrack-tracker/releases/latest) and select it in **Settings → Extensions → Folder, ZIP, or URL**. Connect your server under **Settings → Integrations → Extension accounts → YouTrack** using a permanent token with the YouTrack scope. Use the server origin without `/api`.

**Images and attachments in issue cards (v1.3.3):** Markdown filenames in descriptions and comments are resolved against that issue's YouTrack attachments. Image width hints such as `{width=70%}` are rendered in the card. Attached files that are not embedded inline appear in an **Attachments** list at the end of the description or comment with links to their signed YouTrack URLs.

**Visible projects:** open the YouTrack extension panel after connecting. Check the account shown, clear all, search by key or name, check the projects you want, then save. Reopen Integrations and the issue picker. Preferences are local to the server and account. All includes future projects; none hides everything. This is a display preference, not an access control.

**Filters:** choose a project or sprint under **Saved**, then combine it with **Status** and **People** (assigned to me / created by me). The picker supports a single Saved choice. Use YouTrack search for additional constraints, e.g. `project: DEV, OPS`.

**Pictures:** issue descriptions and comments are returned with YouTrack's picture links rewritten to absolute URLs of the issue's own server — bare file names (`![](image.png)`) and instance-relative paths (`/files/…`) alike — so the cards render them instead of showing a broken-image icon. Width hints such as `{width=70%}` are preserved. External and absolute URLs are left untouched.

**Contributing:** with Node.js 22+, run `npm ci`, `npm run check`, `npm run build`, and `npm test`. Include the rebuilt `service/main.js` and `panel/main.js`. Tests run locally against a simulated host. Please omit credentials and private instance data from issues and pull requests.

## Установка и настройка

Сервис уже собран в `service/main.js`. Для установки не нужны npm, отдельный сервер или файл с токеном.

1. В **Settings → Extensions → Folder, ZIP, or URL** выберите ZIP из [последнего релиза](https://github.com/destroyandromeda/openchamber-youtrack-tracker/releases/latest) или папку клонированного репозитория с `package.json`. Для обновления выберите новый пакет с тем же ID `youtrack`.

2. В YouTrack откройте аватар → **Profile → Account Security → Tokens → New token**. Назовите токен `OpenChamber`, выберите область **YouTrack**, нажмите **Create** и скопируйте Permanent Token. Токен действует с правами вашего пользователя.
3. В **Settings → Integrations → Extension accounts → YouTrack** добавьте аккаунт. Укажите адрес, например `https://your-team.youtrack.cloud`, без `/api`, пути, параметров и логина. Вставьте токен без префикса `Bearer` в поле токена и подтвердите подключение. Для другого сервера добавьте ещё один аккаунт.
4. Выберите проект и найдите задачу по ключу или тексту. Проверьте описание и комментарии. Смена статуса и отправка ответа изменяют задачу в YouTrack. Автоматические комментарии о сессиях включаются отдельно.

## Видимые проекты

Откройте панель расширения **YouTrack**, проверьте сервер и логин. Нажмите **Снять все**, найдите проекты по ключу или названию, поставьте галочки и нажмите **Сохранить**. Откройте Integrations и поиск заново. Панель всегда показывает полный список для повторной настройки.

Выбор хранится в каталоге данных расширения по серверу и ID пользователя. «Выбрать все» включает и будущие проекты. «Снять все» скрывает все проекты, даже если строка поиска заполнена. В Saved остаются спринты досок с выбранными проектами. Видимость не меняет права в YouTrack.

## Фильтры

- **People** — назначенные мне (`Assignee: me`) или созданные мной (`reporter: me`) задачи.
- **Saved** — поиск по доступным проектам и неархивным спринтам. Звёздочкой отмечен текущий спринт каждой доски. **All** сбрасывает выбор.
- **Status** работает совместно с обоими фильтрами. Для одновременного выбора проекта и спринта выберите спринт и укажите `project: DEV` в поиске. В Integrations настройки Default project и Projects by group определяют локальную папку для работы с задачей.
- В SDK 2.10.1 у Saved один выбор и лимит 100 записей. При переполнении каждому типу отводится до 50 мест плюс незанятые места другого типа. Сервис запрашивает первые 100 досок. Для нескольких проектов используйте поиск `project: DEV, OPS` при снятой привязке.

## Изображения

Описание и комментарии возвращаются с перезаписанными ссылками на картинки: голые имена файлов (`![](image.png)`) и относительные пути (`/files/…`) становятся абсолютными URL сервера задачи, поэтому карточка показывает изображение вместо значка ошибки. Маркеры ширины вида `{width=70%}` сохраняются. Внешние и абсолютные ссылки не меняются.

Прикреплённые к задаче файлы, которые не встроены в текст как изображения, добавляются в конец описания (для файлов комментария — в конец этого комментария) блоком **Attachments** со ссылками на выданные YouTrack URL. Черновики и удалённые вложения, а также файлы, уже показанные в тексте, в список не попадают.

## Как это работает

OpenChamber запускает сервис на локальном порту и передаёт запросы на `POST /tracker`. Токен хранит хост. Расширение использует `createTrackerOutbound` с одноразовым для каждого вызова `session.handle`, а хост добавляет `Authorization: Bearer` к запросам `/api/...`. При проверке сервера токена ещё нет, поэтому 401/403 на `auth.probe` допускают переход к проверке токена.

Статусы берутся из поля State проекта. Для перехода сервис находит название по ID в списке проекта, выполняет команду и перечитывает карточку. Категории SDK: `todo`, `in-progress`, `done`, `canceled`. Учитываются `isResolved` и название статуса; для нестандартных процессов настройте `src/state.ts`. Поиск принимает синтаксис YouTrack. Поддерживаются установки с API в корне домена, без префикса пути.

Ограничения SDK: до 500 проектов, 200 статусов, 20 дополнительных полей, 100 комментариев на карточку и 2 МБ на ответ. Сервис возвращает до 50 задач на страницу, при необходимости с курсором.

**Ошибки:** 401 — переподключите аккаунт с новым токеном; 403 — проверьте область токена и права в проекте; 404 при подключении — проверьте адрес сервера; при таймауте проверьте сеть и VPN. Если запись завершилась таймаутом, обновите карточку перед повтором.

## Разработка

Node.js 22+; в папке расширения выполните `npm ci`, `npm run check`, `npm run build`, `npm test`. Для установки используйте папку без `node_modules`. Тест запускает собранный сервис, имитирует хост и ответы YouTrack, проверяет манифест и все девять методов по схемам SDK. Реальный токен не нужен.

Контракт: [API.md](https://github.com/openchamber/openchamber/blob/v2.10.1/packages/sdk/API.md), [GUEST_SERVICES.md](https://github.com/openchamber/openchamber/blob/v2.10.1/packages/sdk/GUEST_SERVICES.md#tracker-provides-tracker).

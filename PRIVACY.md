# Данные и разрешения · Data and permissions

VOT Lingua использует данные страницы для перевода видео и работы с субтитрами. В зависимости от выбранного способа перевода или прокси сторонний сервис может получить ссылку на видео, текст или адрес медиапотока. В проекте есть интеграции с API Яндекса, VOT Worker, прокси для медиапотоков и отдельным сервисом перевода текста. Сетевые запросы обрабатываются соответствующими сервисами.

Черновики карточек и подготовленные части длинного перевода хранятся в профиле браузера; сохранённые части хранятся до семи дней. При экспорте карточка и медиа, если они есть, передаются по настроенному адресу AnkiConnect. Интеграция Obsidian открывает приложение с выбранной заметкой и текстом примера. Для AI передаются выбранный текст и контекст диалога на сервер, указанный в настройках. AI и AnkiConnect остаются локальными только тогда, когда выбраны локальные адреса. Не отправляйте чувствительный текст на сервер, которому не доверяете.

Разрешения браузера нужны для интерфейса на поддерживаемых сайтах, локальных настроек и запросов к сервисам перевода. Подробнее: [руководство](GUIDE.md#9-куда-уходят-данные).

## English

Depending on the chosen translation mode, providers or proxies may receive a video URL, caption or selected text, or a media stream URL. Integrations include Yandex APIs, VOT Worker, a media proxy, and a text translation service. Card drafts and prepared audio parts live in the browser profile; saved audio parts expire after up to seven days. AnkiConnect and AI use the addresses you configure. They stay local only when you choose a local endpoint. Obsidian opens the selected note via a system link. See the [Russian guide](GUIDE.md#9-куда-уходят-данные) for more context.

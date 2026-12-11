# Rave DM Auto-Responder

[![VirusTotal auto_reply.js](https://img.shields.io/badge/VirusTotal%20auto__reply.js-0%2F59%20Clean-brightgreen?logo=virustotal)](https://www.virustotal.com/gui/file/4ba462a582c4fdad3085203cb636dfd4870ab44bff881eae573b285181d55826)
[![VirusTotal Rave_AutoReply.bat](https://img.shields.io/badge/VirusTotal%20Rave__AutoReply.bat-0%2F61%20Clean-brightgreen?logo=virustotal)](https://www.virustotal.com/gui/file/afb9bf5836866aa4dfdc4a04ef292fef9c7252c3055bf1a483e186be01601e35)
[![Telegram](https://img.shields.io/badge/Telegram-%40ryomotik-26A5E4?logo=telegram)](https://t.me/ryomotik)

> **Author / Автор:** Telegram **[@ryomotik](https://t.me/ryomotik)** | GitHub **[@ryomotik](https://github.com/ryomotik)**

Automatically replies to all Direct Messages (1000+ backlog & real-time incoming DMs) in **Rave Desktop** on Windows, marks replied chats as **read/opened**, and runs cleanly in the background without stealing mouse or keyboard focus.

[English](#-english) | [Русский](#-русский)

---

## 🇬🇧 English

### Features
- **Full Backlog + Real-Time Monitoring:** Processes all existing DM conversations (newest first) and continuously picks up new incoming messages.
- **Auto-Mark as Read:** Sends native Rave read receipts (`sendBulkReadReceipts`) so every replied chat is marked as opened/read across desktop and mobile.
- **Zero UI Hijacking:** Connects directly to Rave Desktop's Electron DM window via Chrome DevTools Protocol (CDP) — works even when Rave is minimized.
- **Anti-Spam Protection:** Randomized human-like delay (`3–6s`), automatic error backoff (`30s`), and persistent state (`replied_state.json`) so you never double-reply to the same chat.
- **Live Console Dashboard:** Real-time stats, hotkeys for pause/resume, dry-run testing mode, and live config reload.
- **Zero Dependencies:** Pure Node.js (v18+ / v20+ / v24+ with built-in `fetch` and `WebSocket`).

### Requirements
- **Windows** with [Rave Desktop](https://rave.io/) installed and logged in
- **Node.js 22+** (built-in `WebSocket` and `fetch`)

### Quick Start
1. Clone or download this repository:
   ```bash
   git clone https://github.com/ryomotik/rave-auto-reply.git
   cd rave-auto-reply
   ```
2. Double-click **`Rave_AutoReply.bat`** (or run `node auto_reply.js`).
   - On the **first launch**, an interactive setup wizard will ask for your custom auto-reply text, target mode (`all` or `unseen`), and auto-read option, and save them automatically to `config.json`.
   - To test without sending real messages, run: `node auto_reply.js --dry-run`

### Console Hotkeys
| Key | Action |
|---|---|
| `p` | Pause / Resume |
| `c` | Change auto-reply text on the fly |
| `t` | Toggle Dry-Run (test) / Live mode |
| `r` | Reload `config.json` on the fly |
| `q` | Save progress and exit |

### Configuration (`config.json`)
| Option | Default | Description |
|---|---|---|
| `replyText` | `"Отвечаю только в Telegram: @ryomotik"` | Auto-reply message text |
| `mode` | `"all"` | `"all"` = all chats where the other user sent the last message; `"unseen"` = unread chats only |
| `replyOncePerUser` | `true` | `true` = reply once per chat; `false` = reply to every new incoming message |
| `markAsRead` | `true` | Mark the chat as read/opened when replying |
| `delayMinMs` / `delayMaxMs` | `3000` / `6000` | Random delay range between replies (ms) |
| `debugPort` | `9229` | Local CDP port used to connect to Rave |
| `profileDir` | `""` | Custom `--user-data-dir` path (leave empty for default profile) |
| `dryRun` | `false` | `true` = simulate without sending real messages |

### Security & VirusTotal Reports
Both executable/script files are 100% open-source and verified clean on VirusTotal:

| File | Detection | SHA-256 | Report |
|---|---|---|---|
| `auto_reply.js` | **0 / 59** (Clean) | `4ba462a582c4fdad3085203cb636dfd4870ab44bff881eae573b285181d55826` | [View on VirusTotal](https://www.virustotal.com/gui/file/4ba462a582c4fdad3085203cb636dfd4870ab44bff881eae573b285181d55826) |
| `Rave_AutoReply.bat` | **0 / 61** (Clean) | `afb9bf5836866aa4dfdc4a04ef292fef9c7252c3055bf1a483e186be01601e35` | [View on VirusTotal](https://www.virustotal.com/gui/file/afb9bf5836866aa4dfdc4a04ef292fef9c7252c3055bf1a483e186be01601e35) |

---

## 🇷🇺 Русский

### Возможности
- **Разбор всей истории (1000+ чатов) + новые входящие:** Отвечает на все существующие диалоги (сначала самые свежие) и каждые 5 секунд подхватывает новые сообщения.
- **Авто-прочтение чатов:** Отправляет официальный статус «прочитано» в Rave — чаты сразу отмечаются открытыми и на ПК, и на телефоне.
- **Работа в фоне:** Подключается напрямую к DM-окну Rave через Chrome DevTools Protocol (CDP) — не трогает мышку и клавиатуру, работает даже со свёрнутым Rave.
- **Защита от спама и дублей:** Случайная задержка (`3–6` сек), пауза при ошибках (`30` сек) и сохранение прогресса в `replied_state.json`.
- **Удобная консоль:** Живая статистика, пауза, тестовый режим и перезагрузка конфига на лету.
- **Без лишних библиотек:** Чистый Node.js, ничего устанавливать через `npm` не нужно.

### Требования
- **Windows** с установленным и авторизованным [Rave Desktop](https://rave.io/)
- **Node.js 22+** (встроенные `WebSocket` и `fetch`)

### Быстрый запуск
1. Скачай или склонируй репозиторий:
   ```bash
   git clone https://github.com/ryomotik/rave-auto-reply.git
   cd rave-auto-reply
   ```
2. Запусти **`Rave_AutoReply.bat`** двойным кликом (или `node auto_reply.js`).
   - При **первом запуске** откроется мастер настройки: можно сразу ввести свой текст автоответа, выбрать режим (все чаты или только непрочитанные) и авто-прочтение — всё сохранится в `config.json`.
   - Для безопасного теста без отправки сообщений: `node auto_reply.js --dry-run`

### Управление в консоли
| Клавиша | Действие |
|---|---|
| `p` | Пауза / Продолжить |
| `c` | Изменить текст автоответа прямо в консоли |
| `t` | Переключить тестовый режим (`dryRun`) / боевой |
| `r` | Перечитать `config.json` без перезапуска |
| `q` | Сохранить прогресс и выйти |

### Безопасность и отчёты VirusTotal
Оба файла полностью с открытым исходным кодом и проверены на VirusTotal:

| Файл | Результат | SHA-256 | Отчёт |
|---|---|---|---|
| `auto_reply.js` | **0 / 59** (Чисто) | `4ba462a582c4fdad3085203cb636dfd4870ab44bff881eae573b285181d55826` | [Открыть на VirusTotal](https://www.virustotal.com/gui/file/4ba462a582c4fdad3085203cb636dfd4870ab44bff881eae573b285181d55826) |
| `Rave_AutoReply.bat` | **0 / 61** (Чисто) | `afb9bf5836866aa4dfdc4a04ef292fef9c7252c3055bf1a483e186be01601e35` | [Открыть на VirusTotal](https://www.virustotal.com/gui/file/afb9bf5836866aa4dfdc4a04ef292fef9c7252c3055bf1a483e186be01601e35) |

---

<p align="center">
  Made by <a href="https://t.me/ryomotik">@ryomotik</a> • Telegram: <a href="https://t.me/ryomotik">t.me/ryomotik</a>
</p>

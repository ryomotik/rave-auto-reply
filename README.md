# Rave DM Auto-Responder & Liked Auto-Player

[![VirusTotal Rave_AutoReply.bat](https://img.shields.io/badge/VirusTotal%20Rave__AutoReply.bat-0%2F61%20Clean-brightgreen?logo=virustotal)](https://www.virustotal.com/gui/file/afb9bf5836866aa4dfdc4a04ef292fef9c7252c3055bf1a483e186be01601e35)
[![Telegram](https://img.shields.io/badge/Telegram-%40ryomotik-26A5E4?logo=telegram)](https://t.me/ryomotik)

> **Author / Автор:** Telegram **[@ryomotik](https://t.me/ryomotik)** | GitHub **[@ryomotik](https://github.com/ryomotik)**

A zero-dependency toolkit for **Rave Desktop** on Windows / Набор инструментов для **Rave Desktop** на Windows (без лишних библиотек):
1. **Rave DM Auto-Responder (`auto_reply.js`)** — automatically replies to all Direct Messages (1000+ backlog & real-time incoming DMs) and marks replied chats as **read/opened**. / Автоматически отвечает на все личные сообщения (1000+ старых + новые) и помечает чаты **прочитанными**.
2. **Rave Liked Auto-Player (`liked_player.js`)** — fetches all your **Liked videos** directly from your Rave account, opens a **PUBLIC** room, and loops them 24/7. / Загружает все твои **лайкнутые видео** прямо из Rave, открывает **публичную** комнату и крутит их по кругу 24/7.

[English](#-english) | [Русский](#-русский)

---

## 🇬🇧 English

### 1. Rave DM Auto-Responder (`Rave_AutoReply.bat`)
- **Full Backlog + Real-Time Monitoring:** Processes all existing DM conversations (newest first) and continuously picks up new incoming messages.
- **Auto-Mark as Read:** Sends native Rave read receipts (`sendBulkReadReceipts`) so every replied chat is marked as opened/read across desktop and mobile (compatible with both Stable and Alpha builds).
- **Auto-Accept Friend Requests:** Automatically checks incoming friend requests every 15 seconds and accepts them with a safe rate-limited delay (toggleable via `f` or `config.json`).
- **Interactive First-Run Wizard:** On first launch, prompts you to enter your custom auto-reply text, target mode (`all` or `unseen`), auto-read, and auto-accept friends settings.
- **Anti-Spam Protection:** Randomized human-like delay (`3–6s`), automatic error backoff (`30s`), and persistent state (`replied_state.json`).

**Hotkeys (`auto_reply.js`):**
| Key | Action |
|---|---|
| `p` | Pause / Resume |
| `c` | Change auto-reply text on the fly |
| `f` | Toggle Auto-Accept Friend Requests ON/OFF |
| `t` | Toggle Dry-Run (test) / Live mode |
| `r` | Reload `config.json` on the fly |
| `q` | Save progress and exit |

### 2. Rave Liked Auto-Player (`Rave_LikedPlayer.bat`)
- **Direct Rave Liked List:** Loads all your liked videos directly from your Rave account (up to 500+ items across pages) — no manual playlist files needed.
- **Endless Loop & Public Room:** Automatically starts a room, switches privacy to **PUBLIC** so anyone can join, and plays each video to the end before switching to the next inside the same room.
- **Room Chat Bot (Mentions + Optional Timer/Welcome):** Replies in the room chat when someone tags you, replies to your message, or uses configured keywords (plus optional periodic messages and new-user welcome).
- **Runs Simultaneously:** Uses the same local CDP port (`9229`) as `auto_reply.js`, so both tools can run at the same time in one Rave window.

**Hotkeys (`liked_player.js`):**
| Key | Action |
|---|---|
| `n` / `b` | Next / Previous video |
| `m` | Send a room chat message immediately |
| `s` | Toggle Shuffle mode |
| `p` | Pause / Resume auto-switching |
| `r` | Reload `liked_config.json` & Liked list |
| `q` | Exit |

### Requirements & Quick Start
- **Windows** with [Rave Desktop](https://rave.io/) installed and logged in
- **Node.js 22+** (built-in `WebSocket` and `fetch`, zero `npm install` needed)

```bash
git clone https://github.com/ryomotik/rave-auto-reply.git
cd rave-auto-reply
```
- Double-click **`Rave_AutoReply.bat`** to start the DM auto-responder.
- Double-click **`Rave_LikedPlayer.bat`** to start looping your Rave liked videos in a public room.

### Security & SHA-256 Checksums
All scripts are 100% open-source plain JavaScript / Batch:

| File | SHA-256 | VirusTotal |
|---|---|---|
| `Rave_AutoReply.bat` | `afb9bf5836866aa4dfdc4a04ef292fef9c7252c3055bf1a483e186be01601e35` | [0 / 61 Clean](https://www.virustotal.com/gui/file/afb9bf5836866aa4dfdc4a04ef292fef9c7252c3055bf1a483e186be01601e35) |
| `auto_reply.js` | `709485fe13ea10a19c9b1280678bf05e7139057066847cf01bd6b2038f9d2d9b` | [Check on VirusTotal](https://www.virustotal.com/gui/file/709485fe13ea10a19c9b1280678bf05e7139057066847cf01bd6b2038f9d2d9b) |
| `liked_player.js` | `62f7c30d86bceaafbcdf812cf6fdd94dfe9eaa8698a4763c5d065cf3df98a71c` | [Check on VirusTotal](https://www.virustotal.com/gui/file/62f7c30d86bceaafbcdf812cf6fdd94dfe9eaa8698a4763c5d065cf3df98a71c) |
| `Rave_LikedPlayer.bat` | `6155079ae45c0ba32570589f590d9557ba9c891ef9257bb4037e77ecb4970151` | [Check on VirusTotal](https://www.virustotal.com/gui/file/6155079ae45c0ba32570589f590d9557ba9c891ef9257bb4037e77ecb4970151) |

---

## 🇷🇺 Русский

### 1. Автоответчик ЛС (`Rave_AutoReply.bat`)
- **Разбор всей истории (1000+ чатов) + новые входящие:** Отвечает на все диалоги (сначала самые свежие) и каждые 5 секунд подхватывает новые сообщения.
- **Авто-прочтение чатов:** Отправляет официальный статус «прочитано» в Rave (работает и на обычной, и на Alpha-версии Rave).
- **Автопринятие заявок в друзья:** Каждые 15 секунд проверяет входящие заявки в друзья и автоматически принимает их с безопасной задержкой (можно вкл/выкл клавишей `f` или в `config.json`).
- **Мастер первого запуска:** При первом старте сам спросит твой текст автоответа, режим, авто-прочтение и автопринятие друзей, и сохранит всё в `config.json`.
- **Защита от спама и дублей:** Случайная задержка (`3–6` сек), пауза при ошибках (`30` сек) и сохранение прогресса в `replied_state.json`.

**Управление (`auto_reply.js`):**
| Клавиша | Действие |
|---|---|
| `p` | Пауза / Продолжить |
| `c` | Изменить текст автоответа прямо в консоли |
| `f` | Вкл / выкл автопринятие заявок в друзья |
| `t` | Переключить тестовый режим (`dryRun`) / боевой |
| `r` | Перечитать `config.json` без перезапуска |
| `q` | Сохранить прогресс и выйти |

### 2. Автопроигрыватель лайкнутых видео (`Rave_LikedPlayer.bat`)
- **Прямо из лайкнутых Rave:** Сам загружает все твои лайкнутые видео из аккаунта (до 500+ штук) — никаких ручных списков.
- **Бесконечный повтор + Публичная комната:** Сам создаёт комнату, переводит её в режим **PUBLIC** (чтобы могли заходить другие) и доигрывает каждое видео до конца, переключая следующее прямо внутри комнаты.
- **Чат-бот комнаты (ответ на обращения + опционально таймер/приветствие):** Отвечает в чате комнаты, когда тебя тегают, отвечают на твоё сообщение или пишут ключевые слова (плюс при желании можно включить таймер и приветствие).
- **Совместная работа:** Подключается к тому же порту `9229`, что и автоответчик — можно запускать оба скрипта одновременно.

**Управление (`liked_player.js`):**
| Клавиша | Действие |
|---|---|
| `n` / `b` | Следующее / Предыдущее видео |
| `m` | Отправить сообщение в чат комнаты прямо сейчас |
| `s` | Вкл / выкл перемешивание (`shuffle`) |
| `p` | Пауза / Продолжить автопереключение |
| `r` | Перечитать `liked_config.json` и обновить список |
| `q` | Выход |

### Быстрый запуск
1. Убедись, что установлены [Rave Desktop](https://rave.io/) и **Node.js 22+**.
2. Скачай репозиторий:
   ```bash
   git clone https://github.com/ryomotik/rave-auto-reply.git
   cd rave-auto-reply
   ```
3. Запускай **`Rave_AutoReply.bat`** (автоответчик ЛС) и/или **`Rave_LikedPlayer.bat`** (лайкнутые видео по кругу).

### Безопасность и проверка SHA-256 / VirusTotal
Все скрипты с полностью открытым исходным кодом (чистый JavaScript / Batch):

| Файл | SHA-256 | VirusTotal |
|---|---|---|
| `Rave_AutoReply.bat` | `afb9bf5836866aa4dfdc4a04ef292fef9c7252c3055bf1a483e186be01601e35` | [0 / 61 Чисто](https://www.virustotal.com/gui/file/afb9bf5836866aa4dfdc4a04ef292fef9c7252c3055bf1a483e186be01601e35) |
| `auto_reply.js` | `709485fe13ea10a19c9b1280678bf05e7139057066847cf01bd6b2038f9d2d9b` | [Проверить на VirusTotal](https://www.virustotal.com/gui/file/709485fe13ea10a19c9b1280678bf05e7139057066847cf01bd6b2038f9d2d9b) |
| `liked_player.js` | `62f7c30d86bceaafbcdf812cf6fdd94dfe9eaa8698a4763c5d065cf3df98a71c` | [Проверить на VirusTotal](https://www.virustotal.com/gui/file/62f7c30d86bceaafbcdf812cf6fdd94dfe9eaa8698a4763c5d065cf3df98a71c) |
| `Rave_LikedPlayer.bat` | `6155079ae45c0ba32570589f590d9557ba9c891ef9257bb4037e77ecb4970151` | [Проверить на VirusTotal](https://www.virustotal.com/gui/file/6155079ae45c0ba32570589f590d9557ba9c891ef9257bb4037e77ecb4970151) |

---

<p align="center">
  Made by <a href="https://t.me/ryomotik">@ryomotik</a> • Telegram: <a href="https://t.me/ryomotik">t.me/ryomotik</a>
</p>

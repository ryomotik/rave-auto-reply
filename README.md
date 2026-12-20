# Rave DM Auto-Responder & Liked Auto-Player

[![Telegram](https://img.shields.io/badge/Telegram-%40ryomotik-26A5E4?logo=telegram)](https://t.me/ryomotik)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js)](https://nodejs.org/)
[![Windows](https://img.shields.io/badge/Platform-Windows-0078D6?logo=windows)](https://rave.io/)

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
- **Quiet Auto-Accept Friends (1/min, zero lag):** Uses Rave's direct HTTP API (without triggering Redux/UI re-renders) to accept 1 incoming friend request per minute silently in the background without interfering with video playback.
- **Interactive First-Run Wizard:** On first launch, prompts you to enter your custom auto-reply text, target mode (`all` or `unseen`), auto-read, and quiet friend-accept settings.
- **Anti-Spam Protection:** Randomized human-like delay (`3–6s`), automatic error backoff (`30s`), and persistent state (`replied_state.json`).

**Hotkeys (`auto_reply.js`):**
| Key | Action |
|---|---|
| `p` | Pause / Resume |
| `c` | Change auto-reply text on the fly |
| `f` | Toggle quiet auto-accept friends (1/min) ON/OFF |
| `t` | Toggle Dry-Run (test) / Live mode |
| `r` | Reload `config.json` on the fly |
| `q` | Save progress and exit |

### 2. Rave Universal Auto-Player (`Rave_LikedPlayer.bat`)
- **Rave Liked List OR Any Custom Playlist:** Plays either all your liked videos directly from your Rave account (up to 500+ items) **or** any custom playlist (`playlist.txt` or pasted directly via `l`) — supports YouTube, VK, Rutube, 18+ sites, and any URL supported by Rave, with automatic playlist URL expansion!
- **Endless Loop, Auto-Resume & Public Room:** Automatically starts a room, switches privacy to **PUBLIC** (with `LEADER` mode so guests can't hijack the queue), plays each video to the end before transitioning seamlessly, and saves your last video position in `player_state.json` so after closing the app or rebooting your PC it resumes right where you left off!
- **Room Chat Bot (Mentions + Optional Timer/Welcome):** Replies in the room chat when someone tags you, replies to your message, or uses configured keywords (plus optional periodic messages and new-user welcome).
- **Runs Simultaneously:** Uses the same local CDP port (`9229`) as `auto_reply.js`, so both tools can run at the same time in one Rave window.

**Hotkeys (`liked_player.js`):**
| Key | Action |
|---|---|
| `n` / `b` | Next / Previous video |
| `1..N` / `0` | Jump directly to video `#N` (`0` restarts from `#1`) |
| `l` | Paste a playlist or video URL (YouTube, VK, 18+, etc.) directly in console |
| `v` | Switch source: Rave Liked ⇄ Custom `playlist.txt` |
| `m` | Send a room chat message immediately |
| `s` | Toggle Shuffle mode |
| `p` | Pause / Resume auto-switching |
| `r` | Reload `liked_config.json` & active playlist |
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
- Or double-click **`Rave_Start_All.bat`** to launch **both** cleanly with one click.

### Security & SHA-256 Checksums
All scripts are 100% open-source plain JavaScript / Batch:

| File | SHA-256 | VirusTotal |
|---|---|---|
| `Rave_AutoReply.bat` | `0e5beb3363bebd70968c34a93e168b6ed2940abc5fb6b3daaf94e8426d9d98d2` | [Check on VirusTotal](https://www.virustotal.com/gui/file/0e5beb3363bebd70968c34a93e168b6ed2940abc5fb6b3daaf94e8426d9d98d2) |
| `Rave_LikedPlayer.bat` | `95776816fcbe284d702a596038ee76af4de194b17342e581b780115a04ed1e0e` | [Check on VirusTotal](https://www.virustotal.com/gui/file/95776816fcbe284d702a596038ee76af4de194b17342e581b780115a04ed1e0e) |
| `Rave_Start_All.bat` | `b16609f54b2c74079f0832035d05c5ec1db3012a10b247cf5a1086f22d477287` | [Check on VirusTotal](https://www.virustotal.com/gui/file/b16609f54b2c74079f0832035d05c5ec1db3012a10b247cf5a1086f22d477287) |
| `auto_reply.js` | `79e03f4e80995ee50953ab0c9b3a5142d25b7814af7ebca7d65d7828b7e64eea` | [Check on VirusTotal](https://www.virustotal.com/gui/file/79e03f4e80995ee50953ab0c9b3a5142d25b7814af7ebca7d65d7828b7e64eea) |
| `liked_player.js` | `d65fc2f8b30f2c886243297fe80bb095118db19f746b75acd915607dda016fa6` | [Check on VirusTotal](https://www.virustotal.com/gui/file/d65fc2f8b30f2c886243297fe80bb095118db19f746b75acd915607dda016fa6) |

---

## 🇷🇺 Русский

### 1. Автоответчик ЛС (`Rave_AutoReply.bat`)
- **Разбор всей истории (1000+ чатов) + новые входящие:** Отвечает на все диалоги (сначала самые свежие) и каждые 5 секунд подхватывает новые сообщения.
- **Авто-прочтение чатов:** Отправляет официальный статус «прочитано» в Rave (работает и на обычной, и на Alpha-версии Rave).
- **Тихое автопринятие друзей (1 заявка в минуту, без лагов):** Принимает по 1 заявке в минуту напрямую через HTTP API (без обновления Redux/UI), чтобы не мешать просмотру видео.
- **Мастер первого запуска:** При первом старте сам спросит твой текст автоответа, режим, авто-прочтение и тихое принятие друзей, и сохранит всё в `config.json`.
- **Защита от спама и дублей:** Случайная задержка (`3–6` сек), пауза при ошибках (`30` сек) и сохранение прогресса в `replied_state.json`.

**Управление (`auto_reply.js`):**
| Клавиша | Действие |
|---|---|
| `p` | Пауза / Продолжить |
| `c` | Изменить текст автоответа прямо в консоли |
| `f` | Вкл / выкл тихое принятие друзей (1/мин) |
| `t` | Переключить тестовый режим (`dryRun`) / боевой |
| `r` | Перечитать `config.json` без перезапуска |
| `q` | Сохранить прогресс и выйти |

### 2. Универсальный автопроигрыватель (`Rave_LikedPlayer.bat`)
- **Лайкнутые Rave ИЛИ любой плейлист:** Крутит по кругу либо все твои лайкнутые из Rave (до 500+ видео), **либо** твой плейлист (`playlist.txt` или ссылку прямо в консоль по клавише `l`) — поддерживает YouTube, VK, Rutube, 18+ сайты и любые ссылки, которые открывает Rave (умеет сам разворачивать ссылки на плейлисты!).
- **Бесконечный повтор, автосохранение позиции и Публичная комната:** Сам создаёт комнату, переводит её в режим **PUBLIC + LEADER** (заходить могут все, но плейлист не перебивают), бесшовно переключает ролики и сохраняет текущее видео в `player_state.json` — после закрытия программы или выключения ПК продолжит с того же места!
- **Чат-бот комнаты (ответ на обращения + опционально таймер/приветствие):** Отвечает в чате комнаты, когда тебя тегают, отвечают на твоё сообщение или пишут ключевые слова (плюс при желании можно включить таймер и приветствие).
- **Совместная работа:** Подключается к тому же порту `9229`, что и автоответчик — можно запускать оба скрипта одновременно.

**Управление (`liked_player.js`):**
| Клавиша | Действие |
|---|---|
| `n` / `b` | Следующее / Предыдущее видео |
| `1..N` / `0` | Перейти сразу к видео `#N` (`0` — начать с `#1`) |
| `l` | Вставить ссылку на плейлист или видео прямо в консоль (любой сайт) |
| `v` | Переключить источник: Лайкнутые Rave ⇄ Свой `playlist.txt` |
| `m` | Отправить сообщение в чат комнаты прямо сейчас |
| `s` | Вкл / выкл перемешивание (`shuffle`) |
| `p` | Пауза / Продолжить автопереключение |
| `r` | Перечитать `liked_config.json` и обновить плейлист |
| `q` | Выход |

### Быстрый запуск
1. Убедись, что установлены [Rave Desktop](https://rave.io/) и **Node.js 22+**.
2. Скачай репозиторий:
   ```bash
   git clone https://github.com/ryomotik/rave-auto-reply.git
   cd rave-auto-reply
   ```
3. Запускай **`Rave_AutoReply.bat`** (автоответчик ЛС), **`Rave_LikedPlayer.bat`** (лайкнутые видео по кругу) или сразу оба одним кликом через **`Rave_Start_All.bat`**.

### Безопасность и проверка SHA-256 / VirusTotal
Все скрипты с полностью открытым исходным кодом (чистый JavaScript / Batch):

| Файл | SHA-256 | VirusTotal |
|---|---|---|
| `Rave_AutoReply.bat` | `0e5beb3363bebd70968c34a93e168b6ed2940abc5fb6b3daaf94e8426d9d98d2` | [Проверить на VirusTotal](https://www.virustotal.com/gui/file/0e5beb3363bebd70968c34a93e168b6ed2940abc5fb6b3daaf94e8426d9d98d2) |
| `Rave_LikedPlayer.bat` | `95776816fcbe284d702a596038ee76af4de194b17342e581b780115a04ed1e0e` | [Проверить на VirusTotal](https://www.virustotal.com/gui/file/95776816fcbe284d702a596038ee76af4de194b17342e581b780115a04ed1e0e) |
| `Rave_Start_All.bat` | `b16609f54b2c74079f0832035d05c5ec1db3012a10b247cf5a1086f22d477287` | [Проверить на VirusTotal](https://www.virustotal.com/gui/file/b16609f54b2c74079f0832035d05c5ec1db3012a10b247cf5a1086f22d477287) |
| `auto_reply.js` | `79e03f4e80995ee50953ab0c9b3a5142d25b7814af7ebca7d65d7828b7e64eea` | [Проверить на VirusTotal](https://www.virustotal.com/gui/file/79e03f4e80995ee50953ab0c9b3a5142d25b7814af7ebca7d65d7828b7e64eea) |
| `liked_player.js` | `d65fc2f8b30f2c886243297fe80bb095118db19f746b75acd915607dda016fa6` | [Проверить на VirusTotal](https://www.virustotal.com/gui/file/d65fc2f8b30f2c886243297fe80bb095118db19f746b75acd915607dda016fa6) |

---

<p align="center">
  Made by <a href="https://t.me/ryomotik">@ryomotik</a> • Telegram: <a href="https://t.me/ryomotik">t.me/ryomotik</a>
</p>

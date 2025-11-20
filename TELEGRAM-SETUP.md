# 📱 Telegram Integration Setup Guide

## Overview

Your bot now posts the same surge/crash alerts to **both Twitter and Telegram** simultaneously! Each alert includes:

- The same tweet content formatted for Telegram
- The same stat card image
- Links to trading platforms

---

## 🔧 Setup Instructions

### 1. Create a Telegram Bot

1. Open Telegram and search for `@BotFather`
2. Send `/newbot` command
3. Follow the prompts to:
   - Choose a name for your bot (e.g., "Chain Alpha AI Bot")
   - Choose a username (must end in 'bot', e.g., "ChainAlphaAIBot")
4. **Save the Bot Token** - you'll need this for configuration

Example response:

```
Done! Congratulations on your new bot. You will find it at t.me/ChainAlphaAIBot.
You can now add a description, about section and profile picture for your bot.

Use this token to access the HTTP API:
1234567890:ABCdefGHIjklMNOpqrsTUVwxyz1234567
```

---

### 2. Create a Telegram Channel

1. Open Telegram
2. Create a new channel:

   - Click "New Channel" (or the + icon)
   - Choose a name (e.g., "Chain Alpha AI Alerts")
   - Choose "Public" or "Private"
   - If public, set a username (e.g., `@ChainAlphaAlerts`)

3. **Add your bot as an admin:**
   - Open your channel
   - Go to Channel Info → Administrators
   - Click "Add Administrator"
   - Search for your bot username
   - Add it with "Post Messages" permission

---

### 3. Get Your Channel ID

**For Public Channels:**

- Use the channel username: `@ChainAlphaAlerts`

**For Private Channels:**

1. Forward any message from your channel to `@userinfobot`
2. The bot will reply with the channel ID (e.g., `-1001234567890`)
3. Use this ID as `TELEGRAM_CHANNEL_ID`

---

### 4. Configure Environment Variables

Add these to your `.env` file:

```bash
# Telegram Bot Configuration
TELEGRAM_BOT_TOKEN=1234567890:ABCdefGHIjklMNOpqrsTUVwxyz1234567
TELEGRAM_CHANNEL_ID=@ChainAlphaAlerts
TELEGRAM_ENABLED=true
```

**Important:**

- `TELEGRAM_BOT_TOKEN` - The token from BotFather
- `TELEGRAM_CHANNEL_ID` - Channel username (with @) or channel ID (with -)
- `TELEGRAM_ENABLED` - Set to `true` to enable Telegram posting

---

### 5. Verify Setup

Test your Telegram connection:

```bash
npm start test-telegram
```

Expected output:

```
✅ Telegram bot connection successful. Bot username: @ChainAlphaAIBot
✅ Telegram channel verified: Chain Alpha AI Alerts
```

---

## 📊 How It Works

### Automatic Posting

When the bot detects a surge/crash:

1. **Generates stat card image** (same for both platforms)
2. **Posts to Twitter** with the image
3. **Posts to Telegram** with the same image (if enabled)
4. Continues even if Telegram fails (Twitter post is still recorded)

### Manual Posting with Preview

```bash
# Preview and post to both Twitter and Telegram
npm start preview -- --token=BTC --approve
```

Output:

```
✅ Tweet posted successfully! Tweet ID: 1234567890
📱 Posting to Telegram channel for BTC...
✅ Telegram alert posted successfully (Message ID: 456)
🎉 SUCCESS! Posted to Twitter and Telegram with stat card.
```

---

## 🎨 Message Format

### Telegram Message Example

```
🔥 ⚡ $BTC SURGE DETECTED!

📈 +6.89% in 1hour
💰 Price: $45,234.56
💎 Market Cap: $886.5B
🌐 Bitcoin
📋 bc1qxy2...abc123

🔗 Trade on Uniswap

💡 Strong buying pressure with significant volume increase

⚠️ NFA • DYOR
```

The message uses **HTML formatting** for Telegram:

- `<b>` for bold text
- `<i>` for italic text
- `<code>` for monospace (contract addresses)
- `<a href="">` for links

---

## 🔍 Troubleshooting

### Bot Can't Post to Channel

**Error:** `Chat not found` or `Forbidden: bot is not a member of the channel`

**Solution:**

1. Make sure the bot is added as an **Administrator** (not just a member)
2. Ensure the bot has **"Post Messages"** permission
3. For private channels, use the numeric channel ID (starts with `-100`)

---

### Invalid Bot Token

**Error:** `Unauthorized` or `Invalid token`

**Solution:**

1. Double-check your `TELEGRAM_BOT_TOKEN` in `.env`
2. Make sure there are no extra spaces
3. Get a new token from @BotFather if needed

---

### Channel Not Found

**Error:** `Chat not found`

**Solution:**

- For **public channels**: Use `@channelUsername` format
- For **private channels**: Use the numeric ID (e.g., `-1001234567890`)
- Make sure the bot is added to the channel first

---

## ⚙️ Configuration Options

### Disable Telegram (Twitter Only)

```bash
TELEGRAM_ENABLED=false
```

The bot will continue posting to Twitter only.

### Test Mode

Telegram respects the same test mode as Twitter:

```bash
npm start preview -- --token=BTC
# Shows preview without posting
```

---

## 📝 Message Customization

To customize Telegram messages, edit:

```typescript
// src/services/telegramBot.ts
private generateMessageContent(surge, analysis) {
  // Customize message format here
}
```

---

## 🚀 Deployment on Railway

Railway automatically includes Telegram support!

Just add these environment variables in Railway dashboard:

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_CHANNEL_ID`
- `TELEGRAM_ENABLED=true`

No additional configuration needed! 🎉

---

## 🔒 Security Notes

1. **Never share your bot token** - treat it like a password
2. **Keep your .env file private** - add it to `.gitignore`
3. **Use channel admin permissions** - don't give the bot unnecessary permissions
4. **Monitor your channel** - set up proper moderation

---

## ✅ Success Checklist

- [ ] Created Telegram bot via @BotFather
- [ ] Created Telegram channel
- [ ] Added bot as channel administrator
- [ ] Added `TELEGRAM_BOT_TOKEN` to `.env`
- [ ] Added `TELEGRAM_CHANNEL_ID` to `.env`
- [ ] Set `TELEGRAM_ENABLED=true` in `.env`
- [ ] Tested connection with `npm start test-telegram`
- [ ] Verified a test post appears in the channel

---

## 📞 Support

If you encounter issues:

1. Check the logs for detailed error messages
2. Verify bot permissions in the channel
3. Ensure environment variables are set correctly
4. Test with a simple message first

---

**Your bot now reaches users on both Twitter AND Telegram! 🚀📱**

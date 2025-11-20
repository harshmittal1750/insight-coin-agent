#!/usr/bin/env node

require('dotenv').config();

console.log('\n=== Telegram Configuration Test ===\n');

const botToken = process.env.TELEGRAM_BOT_TOKEN;
const channelId = process.env.TELEGRAM_CHANNEL_ID;
const enabled = process.env.TELEGRAM_ENABLED;

console.log('TELEGRAM_ENABLED:', enabled);
console.log('TELEGRAM_BOT_TOKEN:', botToken ? `${botToken.substring(0, 10)}...` : 'NOT SET');
console.log('TELEGRAM_CHANNEL_ID:', channelId || 'NOT SET');

console.log('\n=== Channel ID Format Check ===\n');

if (channelId) {
  if (channelId.startsWith('@')) {
    console.log('✅ Format: Username format (@username)');
    console.log('   This should work if the bot is added to the channel');
  } else if (channelId.startsWith('-100')) {
    console.log('✅ Format: Supergroup/Channel ID format (-100XXXXXXXXXX)');
    console.log('   This is the correct format for channels');
  } else if (channelId.startsWith('-')) {
    console.log('⚠️  Format: Group ID format (-XXXXXXXXX)');
    console.log('   This might work for groups but not channels');
  } else if (/^\d+$/.test(channelId)) {
    console.log('❌ Format: Plain number (no prefix)');
    console.log('   This is INCORRECT! Channel IDs need -100 prefix');
    console.log(`   Try using: -100${channelId}`);
  } else {
    console.log('❌ Format: Unknown format');
    console.log('   Expected: @username OR -100XXXXXXXXXX');
  }
} else {
  console.log('❌ TELEGRAM_CHANNEL_ID is not set in .env file');
}

console.log('\n=== Recommendations ===\n');

if (!enabled || enabled !== 'true') {
  console.log('⚠️  Set TELEGRAM_ENABLED=true in your .env file');
}

if (!botToken) {
  console.log('❌ Set TELEGRAM_BOT_TOKEN in your .env file');
}

if (!channelId) {
  console.log('❌ Set TELEGRAM_CHANNEL_ID in your .env file');
} else if (!/^(@|-)/.test(channelId)) {
  console.log(`❌ Fix TELEGRAM_CHANNEL_ID format. Current: ${channelId}`);
  if (/^\d+$/.test(channelId)) {
    console.log(`   Suggested: -100${channelId}`);
  }
}

console.log('\n');


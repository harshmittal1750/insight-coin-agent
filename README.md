# 🚀 Crypto Surge Detection and Twitter Bot

An automated cryptocurrency monitoring system that detects significant price surges, performs AI-driven analysis, and publishes informative tweets on Twitter. Built with TypeScript and designed for deployment on Railway.

## 🎯 Features

- **Real-time Price Monitoring**: Continuously fetches cryptocurrency prices from CoinGecko API
- **Intelligent Surge Detection**: Configurable thresholds for detecting price surges across multiple timeframes
- **AI-Powered Analysis**: Uses OpenAI GPT models to analyze surge context and generate insights
- **Automated Twitter Integration**: Posts compelling tweets with surge alerts and analysis
- **Duplicate Prevention**: Smart state management to avoid posting about the same surge multiple times
- **Rate Limiting**: Respects Twitter API limits and configurable posting frequency
- **Railway Ready**: Optimized for deployment on Railway with cron job support

## 🛠️ Technology Stack

- **TypeScript** - Type-safe development
- **Node.js** - Runtime environment
- **CoinGecko API** - Cryptocurrency price data
- **OpenAI API** - AI-powered analysis
- **Twitter API v2** - Tweet posting
- **Winston** - Comprehensive logging
- **Railway** - Cloud deployment platform

## 📋 Prerequisites

- Node.js 18+
- npm or yarn
- API Keys:
  - OpenAI API key
  - Twitter API credentials (Consumer Key, Consumer Secret, Access Token, Access Secret)
  - CoinGecko API key (optional, but recommended for higher rate limits)

## 🚀 Quick Start

### 1. Clone and Install

```bash
git clone <repository-url>
cd insight-coin-ai
npm install
```

### 2. Environment Configuration

Copy the environment template and configure your API keys:

```bash
cp env.example .env
```

Edit `.env` with your API credentials:

```env
# OpenAI Configuration
OPENAI_API_KEY=your_openai_api_key_here
OPENAI_MODEL=gpt-4o-mini

# Twitter API Configuration
TWITTER_CONSUMER_KEY=your_twitter_consumer_key_here
TWITTER_CONSUMER_SECRET=your_twitter_consumer_secret_here
TWITTER_ACCESS_TOKEN=your_twitter_access_token_here
TWITTER_ACCESS_SECRET=your_twitter_access_secret_here

# Surge Detection Configuration (adjust as needed)
SURGE_THRESHOLD_10MIN=5
SURGE_THRESHOLD_30MIN=10
SURGE_THRESHOLD_1HOUR=15
VOLUME_THRESHOLD_MULTIPLIER=2
DUPLICATE_PREVENTION_HOURS=4

# Bot Configuration
CHECK_INTERVAL_MINUTES=10
MAX_TWEETS_PER_HOUR=6
LOG_LEVEL=info
```

### 3. Build and Run

```bash
# Build the project
npm run build

# Run in development mode
npm run dev

# Run in production mode
npm start

# Run a test cycle
npm run start test

# Check bot status
npm run start status
```

## 🔧 Configuration Options

### Surge Detection Thresholds

- `SURGE_THRESHOLD_10MIN`: Minimum % increase in 10 minutes (default: 5%)
- `SURGE_THRESHOLD_30MIN`: Minimum % increase in 30 minutes (default: 10%)
- `SURGE_THRESHOLD_1HOUR`: Minimum % increase in 1 hour (default: 15%)
- `VOLUME_THRESHOLD_MULTIPLIER`: Volume increase multiplier for significance (default: 2x)

### Bot Behavior

- `CHECK_INTERVAL_MINUTES`: How often to check for surges (default: 10 minutes)
- `MAX_TWEETS_PER_HOUR`: Maximum tweets per hour (default: 6)
- `DUPLICATE_PREVENTION_HOURS`: Hours to wait before tweeting about the same token again (default: 4)

### API Configuration

- `CRYPTO_API_URL`: CoinGecko API endpoint (default: https://api.coingecko.com/api/v3)
- `CRYPTO_API_KEY`: Optional CoinGecko API key for higher rate limits
- `OPENAI_MODEL`: OpenAI model to use (default: gpt-4o-mini)

## 🚄 Railway Deployment

This bot is optimized for Railway deployment with built-in health checks and cron job support.

### 1. Deploy to Railway

1. Connect your GitHub repository to Railway
2. Set environment variables in Railway dashboard
3. Deploy using the included `railway.toml` configuration

### 2. Environment Variables on Railway

Set these in your Railway project settings:

```
NODE_ENV=production
RUN_MODE=cron
OPENAI_API_KEY=your_key
TWITTER_CONSUMER_KEY=your_key
TWITTER_CONSUMER_SECRET=your_secret
TWITTER_ACCESS_TOKEN=your_token
TWITTER_ACCESS_SECRET=your_secret
```

### 3. Cron Job Setup

Railway will automatically set up cron jobs based on the `railway.toml` configuration. The bot runs every 10 minutes by default.

## 📁 Project Structure

```
src/
├── bot/
│   └── orchestrator.ts          # Main bot coordination logic
├── config/
│   └── index.ts                 # Configuration management
├── services/
│   ├── priceFetcher.ts         # CoinGecko API integration
│   ├── surgeDetector.ts        # Surge detection algorithms
│   ├── aiAnalyzer.ts           # OpenAI integration
│   ├── twitterBot.ts           # Twitter API integration
│   └── stateManager.ts         # Persistence and duplicate prevention
├── types/
│   └── index.ts                # TypeScript type definitions
├── utils/
│   └── logger.ts               # Logging utilities
└── index.ts                    # Application entry point
```

## 🎛️ Commands

```bash
# Development
npm run dev              # Run with hot reload
npm run build           # Build TypeScript
npm run lint            # Run ESLint

# Production
npm start               # Start the bot
npm run start test      # Run a single test cycle
npm run start status    # Show bot status

# Railway specific
npm run cron            # Run single execution (for cron jobs)
```

## 📊 Monitoring and Logging

The bot provides comprehensive logging and monitoring:

- **Structured Logs**: JSON formatted logs with metadata
- **Log Levels**: Configurable log levels (error, warn, info, debug)
- **File Logging**: Automatic log rotation and archival
- **Health Checks**: Built-in health check endpoint (`/health`)
- **Status Dashboard**: Real-time bot status (`/` endpoint)

### Log Files

- `logs/app.log` - General application logs
- `logs/error.log` - Error-only logs
- `logs/exceptions.log` - Uncaught exceptions
- `logs/rejections.log` - Unhandled promise rejections

## 🔒 Security Best Practices

- **Environment Variables**: All sensitive data stored in environment variables
- **No Hardcoded Secrets**: API keys never committed to source code
- **Rate Limiting**: Built-in rate limiting to respect API quotas
- **Error Handling**: Comprehensive error handling prevents crashes
- **State Persistence**: Duplicate prevention survives restarts

## 🧪 Testing

```bash
# Run a test detection cycle
npm run start test

# Check current bot status
npm run start status

# View logs
tail -f logs/app.log
```

## 🔧 Troubleshooting

### Common Issues

1. **API Connection Failures**

   - Verify API keys are correct
   - Check network connectivity
   - Review rate limits

2. **No Surges Detected**

   - Lower surge thresholds in configuration
   - Check if markets are active
   - Verify price data is being fetched

3. **Tweet Posting Failures**
   - Verify Twitter API credentials
   - Check Twitter API rate limits
   - Review tweet content for policy violations

### Debug Mode

Set `LOG_LEVEL=debug` for verbose logging:

```bash
LOG_LEVEL=debug npm start
```

## 📈 Performance Optimization

- **API Caching**: Intelligent caching of price data
- **Batch Processing**: Efficient handling of multiple surges
- **Memory Management**: Automatic cleanup of old state data
- **Rate Limiting**: Optimized API request patterns

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🆘 Support

For support and questions:

1. Check the [troubleshooting guide](#troubleshooting)
2. Review the logs for error messages
3. Open an issue with detailed information

## 🎯 Roadmap

- [ ] Support for additional crypto exchanges
- [ ] Advanced technical analysis integration
- [ ] Discord/Telegram bot support
- [ ] Web dashboard for monitoring
- [ ] Machine learning price prediction
- [ ] Multi-language tweet support

---

**⚠️ Disclaimer**: This bot is for educational and informational purposes only. Cryptocurrency investments carry risk, and this bot does not provide financial advice. Always do your own research before making investment decisions.

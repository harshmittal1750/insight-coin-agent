# 🚀 Crypto Surge Detection and Twitter Bot

An automated cryptocurrency monitoring system that detects significant price surges, performs AI-driven analysis, and publishes informative tweets on Twitter. Built with TypeScript and designed for deployment on Railway.

## 🎯 Enhanced Features

### 🔍 **Multi-Chain Token Discovery**

- **GeckoTerminal Integration** - Access 1,500+ DEXs across 200+ blockchain networks
- **Multi-chain support** - Solana, Base, Arbitrum, Polygon, BSC, Avalanche, Optimism
- **Trending tokens** - Real-time trending tokens across all major DEXs
- **Memecoin detection** - Advanced pattern recognition for popular memecoins
- **Low-medium cap gems** - Target tokens with $1M-$100M market cap for high potential
- **New token discovery** - Catch newly launched tokens before they explode

### 📊 **Advanced Analytics & Visualization**

- **OHLCV chart generation** - Beautiful price charts with volume data and candlesticks
- **Surge visualization** - Visual representation of price movements and patterns
- **Multi-timeframe analysis** - 1-minute, 1-hour, and 1-day chart generation
- **Volume spike detection** - Identify unusual trading activity and whale movements
- **Technical pattern recognition** - Detect breakouts, trends, and reversal patterns

### 🤖 **Smart Detection & AI Analysis**

- **Bidirectional surge detection** - Both explosive pumps AND dramatic crashes
- **AI-powered analysis** - OpenAI GPT models provide context and insights
- **Feature-based architecture** - Modular system supporting 7+ feature types
- **Smart deduplication** - Advanced algorithms prevent spam and repetitive content
- **Intelligent scheduling** - Strategic posting throughout the day for maximum engagement

### 📱 **Enhanced Social Media**

- **Automated Twitter posting** with high-quality chart images
- **Thread publishing** for detailed technical analysis
- **Multiple content tiers** - Basic tweets to Alpha-level insights
- **Premium features** - Exclusive data and trading signals
- **Rate limiting & optimization** - Respect platform limits while maximizing reach

## 🛠️ Technology Stack

- **TypeScript** - Type-safe development with enhanced interfaces
- **Node.js** - Runtime environment with async/await patterns
- **CoinGecko API** - Traditional cryptocurrency market data
- **GeckoTerminal API** - Real-time DEX data across 200+ networks
- **OpenAI API** - AI-powered analysis and content generation
- **Twitter API v2** - Tweet posting with media upload support
- **Canvas** - High-quality chart generation and visualization
- **Winston** - Comprehensive logging and monitoring
- **Railway** - Cloud deployment platform with cron support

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
│   └── orchestrator.ts          # Enhanced bot coordination with multi-chain support
├── config/
│   └── index.ts                 # Feature-based configuration management
├── services/
│   ├── priceFetcher.ts         # Traditional CoinGecko API integration
│   ├── enhancedPriceFetcher.ts # Multi-source token discovery (CoinGecko + GeckoTerminal)
│   ├── geckoTerminalApi.ts     # GeckoTerminal DEX data integration
│   ├── surgeDetector.ts        # Bidirectional surge detection (pumps & crashes)
│   ├── featureManager.ts       # Modular feature detection system
│   ├── chartGenerator.ts       # OHLCV chart generation with Canvas
│   ├── aiAnalyzer.ts           # OpenAI GPT integration
│   ├── enhancedAnalyzer.ts     # Advanced multi-feature analysis
│   ├── twitterBot.ts           # Twitter API with image upload support
│   ├── threadPublisher.ts      # Thread publishing for detailed analysis
│   ├── premiumFeatures.ts      # Premium tier content generation
│   └── stateManager.ts         # Enhanced state management with feature tracking
├── types/
│   └── index.ts                # Comprehensive TypeScript definitions
├── utils/
│   └── logger.ts               # Advanced logging with structured data
└── index.ts                    # Application entry point with feature commands
```

## 🎛️ Commands

```bash
# Development
npm run dev              # Run with hot reload
npm run build           # Build TypeScript
npm run lint            # Run ESLint

# Production
npm start               # Start the bot in continuous mode
npm run start test      # Run a single test cycle
npm run start status    # Show bot status

# Enhanced Feature Commands
npm run start post -- --tier=pro --token=BTC     # Manual post about specific token
npm run start feature -- --type=price_surge      # Post about price surges
npm run start feature -- --type=volume_spike     # Post about volume spikes
npm run start feature -- --type=market_trend     # Post about market trends
npm run start feature -- --type=whale_alert      # Post about whale movements
npm run start features                           # List all available features
npm run start tokens                            # List available tokens

# Feature Options
npm run start feature -- --type=price_surge --token=SOL --force
npm run start feature -- --type=memecoin --test  # Test mode (no actual posting)

# Railway specific
npm run cron            # Run single execution (for cron jobs)
```

### 🎯 Available Feature Types

- **price_surge** - Detects both explosive pumps and dramatic crashes
- **volume_spike** - Unusual trading activity and volume increases
- **market_trend** - Overall market movements and sector trends
- **whale_alert** - Large transactions and whale movements
- **social_sentiment** - Social media buzz and sentiment changes
- **technical_pattern** - Chart patterns and technical breakouts
- **news_impact** - News-driven price movements and events

## 📊 Monitoring and Logging

The bot provides comprehensive logging and monitoring:

- **Structured Logs**: JSON formatted logs with metadata
- **Service-Specific Rate Limits**: Clear identification of which API hit limits
- **Log Levels**: Configurable log levels (error, warn, info, debug)
- **File Logging**: Automatic log rotation and archival
- **Health Checks**: Built-in health check endpoint (`/health`)
- **Status Dashboard**: Real-time bot status (`/` endpoint)

### 🚦 Rate Limit Management

**Twitter API**: 17 posts per day maximum

- Daily reset at midnight
- Specific logging: `📱 Twitter rate limit reached: X/17 daily tweets used`

**GeckoTerminal API**: 30 calls per minute maximum

- Automatic rate limiting with retry logic
- Specific logging: `🦎 GeckoTerminal rate limit reached (X/30 calls/min)`

**OpenAI API**: Usage-based limits

- Automatic detection of rate limit and quota errors
- Specific logging: `🤖 OpenAI rate limit exceeded` or `🤖 OpenAI quota insufficient`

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

# Crypto Chart Generator

A Node.js function to generate high-quality candlestick chart images for crypto surge alerts. Perfect for attaching to Twitter posts showing price movements.

## Features

- 📊 **Candlestick Charts**: Real-time OHLC (Open, High, Low, Close) data visualization
- 🔄 **Binance API Integration**: Fetches live data from Binance
- 🎨 **Twitter-Optimized**: Clean, dark-themed charts (600x350px)
- ⚡ **Smart Intervals**: Automatically selects 15m or 1h intervals based on timeframe
- 🖼️ **Buffer Output**: Returns chart as Buffer for easy attachment to tweets
- 🎯 **Error Handling**: Robust error handling and logging

## Installation

### 1. Install Dependencies

```bash
npm install quickchart-js
```

Note: `axios` is already included in your dependencies.

### 2. Or use the provided package.json

The `quickchart-js` package has already been added to your `package.json`. Just run:

```bash
npm install
```

## Usage

### Basic Usage

```typescript
import { generateChartImage } from './src/services/chartGenerator';
import fs from 'fs/promises';

// Generate a chart for Bitcoin over the last 60 minutes
const chartBuffer = await generateChartImage('BTC', 60);

// Save to file
await fs.writeFile('test_chart.png', chartBuffer);

console.log('Chart saved successfully!');
```

### Example with Different Timeframes

```typescript
// Short timeframe (uses 15-minute candles)
const shortChart = await generateChartImage('ETH', 30);

// Medium timeframe (uses 15-minute candles)
const mediumChart = await generateChartImage('SOL', 120);

// Long timeframe (uses 1-hour candles)
const longChart = await generateChartImage('BNB', 180);
```

### Integration with Surge Alerts

```typescript
async function postSurgeAlert(ticker: string, surgePercentage: number) {
  try {
    // Generate chart for the surge
    const chartBuffer = await generateChartImage(ticker, 60);
    
    // Create tweet text
    const tweetText = `🚨 SURGE ALERT! ${ticker} is up ${surgePercentage}% in the last hour! 📈`;
    
    // Upload media and post tweet (your existing Twitter bot code)
    const mediaId = await twitterClient.v1.uploadMedia(chartBuffer, { 
      mimeType: 'image/png' 
    });
    
    await twitterClient.v2.tweet({
      text: tweetText,
      media: { media_ids: [mediaId] }
    });
    
    console.log(`Posted surge alert for ${ticker}`);
  } catch (error) {
    console.error('Failed to post surge alert:', error);
  }
}
```

## Function Signature

```typescript
async function generateChartImage(
  ticker: string,
  timeFrameMinutes: number
): Promise<Buffer>
```

### Parameters

- **ticker** (`string`): The crypto ticker symbol (e.g., 'BTC', 'ETH', 'SOL', 'ZK')
  - Automatically formatted to Binance symbol format (adds 'USDT' suffix)
  
- **timeFrameMinutes** (`number`): The timeframe to analyze in minutes
  - `<= 120 minutes`: Uses 15-minute candles, fetches 1 day of data (96 points)
  - `> 120 minutes`: Uses 1-hour candles, fetches 3 days of data (72 points)

### Returns

- **Promise<Buffer>**: The chart image as a Buffer, ready to save or upload

## Testing

### Quick Test

Run the test script to generate sample charts:

```bash
npm run test:chart
```

This will generate charts for BTC, ETH, and SOL in the `charts/` directory.

### Manual Test

```bash
# Using tsx (already in your project)
tsx src/scripts/testChartGenerator.ts

# After building
node dist/scripts/testChartGenerator.js
```

### Save Test Chart

```typescript
import { generateChartImage } from './src/services/chartGenerator';
import fs from 'fs/promises';

const buffer = await generateChartImage('BTC', 120);
await fs.writeFile('test_chart.png', buffer);
```

## Chart Styling

The charts are styled for optimal Twitter display:

- **Dimensions**: 600x350 pixels
- **Background**: Dark (#212121)
- **Up Candles**: Green (#00C853)
- **Down Candles**: Red (#E53935)
- **Labels**: Subtle gray (#9E9E9E)
- **Grid Lines**: Minimal, semi-transparent
- **Y-axis**: Hidden (only visual shape matters)
- **Legend**: Disabled

## API Details

### Binance API Endpoint

The function uses the Binance public API:

- **Endpoint**: `https://api.binance.com/api/v3/uiKlines`
- **Method**: GET
- **Rate Limit**: Public API (no authentication required)
- **Max Data Points**: 1000 per request

### Response Format

```json
[
  [
    1499040000000,      // Kline open time
    "0.01634790",       // Open price
    "0.80000000",       // High price
    "0.01575800",       // Low price
    "0.01577100",       // Close price
    "148976.11427815",  // Volume
    1499644799999,      // Kline close time
    "2434.19055334",    // Quote asset volume
    308,                // Number of trades
    "1756.87402397",    // Taker buy base asset volume
    "28.46694368",      // Taker buy quote asset volume
    "0"                 // Unused field
  ]
]
```

## Error Handling

The function includes comprehensive error handling:

```typescript
try {
  const buffer = await generateChartImage('INVALID', 60);
} catch (error) {
  if (error.message.includes('Invalid symbol')) {
    console.error('The ticker symbol is not valid on Binance');
  } else if (error.message.includes('Failed to fetch data')) {
    console.error('Network error or Binance API is down');
  } else {
    console.error('Unknown error:', error);
  }
}
```

## Troubleshooting

### Common Issues

1. **"Invalid symbol or parameters for Binance API"**
   - The ticker doesn't exist on Binance
   - Try a more common ticker like 'BTC', 'ETH', or 'BNB'

2. **"Failed to fetch data from Binance"**
   - Network connectivity issues
   - Binance API might be temporarily down
   - Check your internet connection

3. **"Failed to generate chart image"**
   - QuickChart API might be temporarily unavailable
   - Check the chart configuration

### Debug Mode

Enable detailed logging:

```typescript
import { logger } from './src/utils/logger';

// Your logger should already be configured
// Check logs/app.log for detailed information
```

## Performance

- **Data Fetching**: ~500ms (depends on network)
- **Chart Generation**: ~1-2 seconds (QuickChart API)
- **Total Time**: ~2-3 seconds per chart

## Future Enhancements

Possible improvements:

- [ ] Add volume bars below candlesticks
- [ ] Support for multiple exchanges (not just Binance)
- [ ] Add technical indicators (MA, RSI, MACD)
- [ ] Custom color schemes
- [ ] Different chart types (line, area)
- [ ] Local chart rendering (avoid API dependency)

## License

MIT License - Feel free to use in your project!

## Support

For issues or questions, check the logs at:
- `logs/app.log` - General application logs
- `logs/error.log` - Error logs

---

**Happy charting! 📊🚀**


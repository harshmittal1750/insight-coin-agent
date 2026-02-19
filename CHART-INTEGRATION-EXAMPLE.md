# Chart Generator Integration Example

This document shows how to integrate the chart generator with your existing surge detection system.

## Integration with Surge Detector

### Option 1: Modify Twitter Bot Service

Update your `twitterBot.ts` to include chart generation:

```typescript
import { generateChartImage } from './chartGenerator';

export class TwitterBot {
  // ... existing code ...

  async postSurgeAlert(
    ticker: string,
    currentPrice: number,
    priceChange: number,
    percentChange: number,
    timeFrame: number = 60
  ): Promise<void> {
    try {
      // Generate the chart
      logger.info(`Generating chart for ${ticker} surge alert...`);
      const chartBuffer = await generateChartImage(ticker, timeFrame);
      
      // Upload the chart image
      const mediaId = await this.client.v1.uploadMedia(chartBuffer, {
        mimeType: 'image/png',
        target: 'tweet'
      });
      
      // Create tweet text with surge info
      const tweetText = this.formatSurgeTweet(
        ticker,
        currentPrice,
        percentChange,
        timeFrame
      );
      
      // Post tweet with chart
      await this.client.v2.tweet({
        text: tweetText,
        media: { media_ids: [mediaId] }
      });
      
      logger.info(`Posted surge alert with chart for ${ticker}`);
    } catch (error) {
      logger.error(`Failed to post surge alert with chart for ${ticker}:`, error);
      
      // Fallback: post without chart
      await this.postWithoutChart(ticker, currentPrice, percentChange);
    }
  }

  private formatSurgeTweet(
    ticker: string,
    currentPrice: number,
    percentChange: number,
    timeFrame: number
  ): string {
    const emoji = percentChange > 0 ? '🚀' : '📉';
    const direction = percentChange > 0 ? 'SURGE' : 'CRASH';
    
    return `${emoji} ${direction} ALERT!\n\n` +
           `$${ticker} ${percentChange > 0 ? '+' : ''}${percentChange.toFixed(2)}%\n` +
           `Current Price: $${currentPrice.toFixed(6)}\n` +
           `Timeframe: ${timeFrame} minutes\n\n` +
           `#Crypto #${ticker} #Trading`;
  }

  private async postWithoutChart(
    ticker: string,
    currentPrice: number,
    percentChange: number
  ): Promise<void> {
    // Fallback method without chart
    const tweetText = this.formatSurgeTweet(ticker, currentPrice, percentChange, 60);
    await this.client.v2.tweet({ text: tweetText });
  }
}
```

### Option 2: Modify Orchestrator

Update your `orchestrator.ts` to include chart generation in surge detection:

```typescript
import { generateChartImage } from '../services/chartGenerator';

export class BotOrchestrator {
  // ... existing code ...

  async detectAndPostSurges(): Promise<void> {
    try {
      const surges = await this.surgeDetector.detectSurges();
      
      for (const surge of surges) {
        try {
          // Generate chart for this surge
          const chartBuffer = await generateChartImage(
            surge.ticker,
            this.config.surgeTimeFrame || 60
          );
          
          // Post to Twitter with chart
          await this.twitterBot.postSurgeAlertWithChart(
            surge.ticker,
            surge.currentPrice,
            surge.priceChange,
            surge.percentChange,
            chartBuffer
          );
          
          // Update state
          await this.stateManager.recordSurgeAlert(surge.ticker);
          
        } catch (chartError) {
          logger.error(`Failed to generate chart for ${surge.ticker}, posting without chart`, chartError);
          
          // Fallback: post without chart
          await this.twitterBot.postSurgeAlert(
            surge.ticker,
            surge.currentPrice,
            surge.priceChange,
            surge.percentChange
          );
        }
      }
    } catch (error) {
      logger.error('Error in surge detection:', error);
    }
  }
}
```

### Option 3: Standalone Chart Service

Create a dedicated service that wraps chart generation:

```typescript
// src/services/surgeChartService.ts

import { generateChartImage } from './chartGenerator';
import { logger } from '../utils/logger';
import fs from 'fs/promises';
import path from 'path';

export class SurgeChartService {
  private chartsDir: string;

  constructor(chartsDir: string = 'charts') {
    this.chartsDir = chartsDir;
  }

  /**
   * Generates a chart for a surge alert and optionally saves it
   */
  async generateSurgeChart(
    ticker: string,
    timeFrameMinutes: number,
    saveLocal: boolean = false
  ): Promise<Buffer> {
    try {
      logger.info(`Generating surge chart for ${ticker}`);
      
      const chartBuffer = await generateChartImage(ticker, timeFrameMinutes);
      
      if (saveLocal) {
        await this.saveChart(ticker, chartBuffer);
      }
      
      return chartBuffer;
    } catch (error) {
      logger.error(`Failed to generate chart for ${ticker}:`, error);
      throw error;
    }
  }

  /**
   * Saves a chart buffer to disk
   */
  private async saveChart(ticker: string, buffer: Buffer): Promise<string> {
    const filename = `surge_${ticker}_${Date.now()}.png`;
    const filepath = path.join(this.chartsDir, filename);
    
    await fs.mkdir(this.chartsDir, { recursive: true });
    await fs.writeFile(filepath, buffer);
    
    logger.info(`Saved chart to ${filepath}`);
    return filepath;
  }

  /**
   * Generates charts for multiple surges in parallel
   */
  async generateMultipleCharts(
    surges: Array<{ ticker: string; timeFrame: number }>
  ): Promise<Map<string, Buffer>> {
    const results = new Map<string, Buffer>();
    
    const chartPromises = surges.map(async (surge) => {
      try {
        const buffer = await generateChartImage(surge.ticker, surge.timeFrame);
        results.set(surge.ticker, buffer);
      } catch (error) {
        logger.error(`Failed to generate chart for ${surge.ticker}:`, error);
      }
    });
    
    await Promise.all(chartPromises);
    return results;
  }

  /**
   * Cleanup old chart files (older than N days)
   */
  async cleanupOldCharts(daysToKeep: number = 7): Promise<void> {
    try {
      const files = await fs.readdir(this.chartsDir);
      const cutoffTime = Date.now() - (daysToKeep * 24 * 60 * 60 * 1000);
      
      for (const file of files) {
        if (!file.startsWith('surge_') || !file.endsWith('.png')) {
          continue;
        }
        
        const filepath = path.join(this.chartsDir, file);
        const stats = await fs.stat(filepath);
        
        if (stats.mtimeMs < cutoffTime) {
          await fs.unlink(filepath);
          logger.info(`Deleted old chart: ${file}`);
        }
      }
    } catch (error) {
      logger.error('Error cleaning up old charts:', error);
    }
  }
}

// Example usage
const chartService = new SurgeChartService();

// Generate and post a single surge
const buffer = await chartService.generateSurgeChart('BTC', 60, true);

// Generate multiple charts in parallel
const surges = [
  { ticker: 'BTC', timeFrame: 60 },
  { ticker: 'ETH', timeFrame: 60 },
  { ticker: 'SOL', timeFrame: 120 }
];
const charts = await chartService.generateMultipleCharts(surges);

// Cleanup old charts weekly
await chartService.cleanupOldCharts(7);
```

## Complete Example: End-to-End Flow

Here's a complete example showing the entire flow from surge detection to posting:

```typescript
// In your main orchestrator or surge detection loop

import { SurgeDetector } from './services/surgeDetector';
import { TwitterBot } from './services/twitterBot';
import { generateChartImage } from './services/chartGenerator';
import { logger } from './utils/logger';

async function handleSurgeDetection() {
  const surgeDetector = new SurgeDetector();
  const twitterBot = new TwitterBot();
  
  try {
    // 1. Detect surges
    logger.info('Checking for price surges...');
    const surges = await surgeDetector.detectSurges();
    
    if (surges.length === 0) {
      logger.info('No surges detected');
      return;
    }
    
    // 2. Process each surge
    for (const surge of surges) {
      logger.info(`Processing surge for ${surge.ticker}: ${surge.percentChange}%`);
      
      try {
        // 3. Generate chart
        const chartBuffer = await generateChartImage(
          surge.ticker,
          60 // Last 60 minutes
        );
        
        // 4. Upload chart to Twitter
        const mediaId = await twitterBot.client.v1.uploadMedia(chartBuffer, {
          mimeType: 'image/png'
        });
        
        // 5. Create tweet text
        const tweetText = 
          `🚨 ${surge.percentChange > 0 ? 'SURGE' : 'CRASH'} ALERT!\n\n` +
          `$${surge.ticker} ${surge.percentChange > 0 ? '+' : ''}${surge.percentChange.toFixed(2)}%\n` +
          `Price: $${surge.currentPrice.toFixed(6)}\n` +
          `Time: Last 60 minutes\n\n` +
          `#Crypto #${surge.ticker}`;
        
        // 6. Post tweet with chart
        const tweet = await twitterBot.client.v2.tweet({
          text: tweetText,
          media: { media_ids: [mediaId] }
        });
        
        logger.info(`Posted surge alert for ${surge.ticker}: ${tweet.data.id}`);
        
        // 7. Optional: Save chart locally for records
        await fs.writeFile(
          `charts/surge_${surge.ticker}_${Date.now()}.png`,
          chartBuffer
        );
        
      } catch (error) {
        logger.error(`Failed to process surge for ${surge.ticker}:`, error);
        
        // Fallback: post text-only alert
        try {
          await twitterBot.postTextOnlyAlert(surge);
        } catch (fallbackError) {
          logger.error(`Fallback also failed for ${surge.ticker}:`, fallbackError);
        }
      }
      
      // Rate limiting: wait between tweets
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
    
  } catch (error) {
    logger.error('Error in surge detection flow:', error);
  }
}

// Run every 15 minutes
setInterval(handleSurgeDetection, 15 * 60 * 1000);
```

## Configuration Options

Add these to your config file:

```typescript
// src/config/index.ts

export const config = {
  // ... existing config ...
  
  charts: {
    enabled: true,
    saveLocalCopy: true,
    chartsDirectory: 'charts',
    cleanupDays: 7,
    defaultTimeFrame: 60, // minutes
    retryOnFailure: true,
    fallbackToTextOnly: true
  },
  
  surge: {
    timeFrame: 60, // minutes to check
    chartTimeFrame: 60, // minutes to show in chart (can be different)
    includeChart: true
  }
};
```

## Error Handling Best Practices

```typescript
async function robustChartGeneration(ticker: string, timeFrame: number) {
  const MAX_RETRIES = 3;
  let attempt = 0;
  
  while (attempt < MAX_RETRIES) {
    try {
      return await generateChartImage(ticker, timeFrame);
    } catch (error) {
      attempt++;
      logger.warn(`Chart generation attempt ${attempt} failed for ${ticker}:`, error);
      
      if (attempt >= MAX_RETRIES) {
        logger.error(`All ${MAX_RETRIES} attempts failed for ${ticker}`);
        throw error;
      }
      
      // Exponential backoff
      await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, attempt)));
    }
  }
}
```

## Testing Your Integration

```typescript
// Quick integration test
async function testIntegration() {
  const ticker = 'BTC';
  const timeFrame = 60;
  
  console.log('1. Testing chart generation...');
  const buffer = await generateChartImage(ticker, timeFrame);
  console.log(`✓ Chart generated (${buffer.length} bytes)`);
  
  console.log('2. Testing file save...');
  await fs.writeFile('test_integration.png', buffer);
  console.log('✓ Chart saved');
  
  console.log('3. Testing Twitter upload (dry run)...');
  // Add your Twitter client test here
  
  console.log('✅ Integration test passed!');
}
```

---

**Ready to integrate! 🚀**


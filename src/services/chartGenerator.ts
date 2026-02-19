import axios from 'axios';
import QuickChart from 'quickchart-js';
import { logger } from '../utils/logger';

interface CandlestickData {
  t: number;  // timestamp
  o: number;  // open
  h: number;  // high
  l: number;  // low
  c: number;  // close
}

/**
 * Generates a candlestick chart image for a given crypto ticker
 * @param ticker - The crypto ticker symbol (e.g., 'ZK', 'BTC', 'ETH')
 * @param timeFrameMinutes - The timeframe to analyze in minutes
 * @returns Promise<Buffer> - The chart image as a buffer
 */
export async function generateChartImage(
  ticker: string,
  timeFrameMinutes: number
): Promise<Buffer> {
  try {
    logger.info(`Generating chart for ${ticker} with timeframe ${timeFrameMinutes} minutes`);

    // Step 1: Format ticker to Binance symbol format
    const symbol = formatTickerToBinanceSymbol(ticker);
    logger.info(`Formatted symbol: ${symbol}`);

    // Step 2: Determine interval and data points based on timeframe
    const { interval, dataPoints } = determineIntervalAndDataPoints(timeFrameMinutes);
    logger.info(`Using interval: ${interval}, fetching ${dataPoints} data points`);

    // Step 3: Fetch candlestick data from Binance
    const candlestickData = await fetchBinanceCandlestickData(symbol, interval, dataPoints);
    logger.info(`Fetched ${candlestickData.length} candlesticks`);

    // Step 4: Generate chart image
    const chartBuffer = await generateChartFromData(ticker, candlestickData, interval);
    logger.info(`Chart generated successfully for ${ticker}`);

    return chartBuffer;
  } catch (error) {
    logger.error(`Error generating chart for ${ticker}:`, error);
    throw new Error(`Failed to generate chart: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Formats a ticker to Binance symbol format (e.g., 'ZK' -> 'ZKUSDT')
 */
function formatTickerToBinanceSymbol(ticker: string): string {
  const cleanTicker = ticker.toUpperCase().trim();
  
  // If already has USDT, return as is
  if (cleanTicker.endsWith('USDT')) {
    return cleanTicker;
  }
  
  // Add USDT suffix
  return `${cleanTicker}USDT`;
}

/**
 * Determines the optimal interval and number of data points based on timeframe
 */
function determineIntervalAndDataPoints(timeFrameMinutes: number): {
  interval: string;
  dataPoints: number;
} {
  if (timeFrameMinutes <= 120) {
    // For 2 hours or less, use 15-minute candles, fetch 1 day of data (96 points)
    return {
      interval: '15m',
      dataPoints: 96
    };
  } else {
    // For more than 2 hours, use 1-hour candles, fetch 3 days of data (72 points)
    return {
      interval: '1h',
      dataPoints: 72
    };
  }
}

/**
 * Fetches candlestick data from Binance API
 */
async function fetchBinanceCandlestickData(
  symbol: string,
  interval: string,
  limit: number
): Promise<CandlestickData[]> {
  try {
    const url = 'https://api.binance.com/api/v3/uiKlines';
    const params = {
      symbol,
      interval,
      limit: Math.min(limit, 1000) // Binance max is 1000
    };

    logger.info(`Fetching data from Binance: ${url}`, params);

    const response = await axios.get(url, {
      params,
      timeout: 10000 // 10 second timeout
    });

    if (!response.data || !Array.isArray(response.data)) {
      throw new Error('Invalid response from Binance API');
    }

    // Transform Binance data to our format
    const candlestickData: CandlestickData[] = response.data.map((candle: any[]) => ({
      t: candle[0],           // Kline open time
      o: parseFloat(candle[1]), // Open price
      h: parseFloat(candle[2]), // High price
      l: parseFloat(candle[3]), // Low price
      c: parseFloat(candle[4])  // Close price
    }));

    return candlestickData;
  } catch (error) {
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 400) {
        throw new Error(`Invalid symbol or parameters for Binance API: ${symbol}`);
      }
      logger.error(`Binance API error:`, error.response?.data);
    }
    throw new Error(`Failed to fetch data from Binance: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Generates a chart image from candlestick data using QuickChart
 * Uses a line chart with area fill to show price movement (more reliable than candlesticks)
 */
async function generateChartFromData(
  ticker: string,
  candlestickData: CandlestickData[],
  interval: string
): Promise<Buffer> {
  try {
    const chart = new QuickChart();
    
    // Set chart dimensions optimized for Twitter
    chart.setWidth(600);
    chart.setHeight(350);
    chart.setBackgroundColor('#212121');

    // Prepare data for line chart using close prices
    const labels = candlestickData.map(candle => new Date(candle.t).toISOString());
    const closePrices = candlestickData.map(candle => candle.c);
    const highPrices = candlestickData.map(candle => candle.h);
    const lowPrices = candlestickData.map(candle => candle.l);
    
    // Calculate color based on overall trend
    const firstPrice = closePrices[0];
    const lastPrice = closePrices[closePrices.length - 1];
    const isUpTrend = lastPrice > firstPrice;
    const trendColor = isUpTrend ? '#00C853' : '#E53935';
    const fillColor = isUpTrend ? 'rgba(0, 200, 83, 0.2)' : 'rgba(229, 57, 53, 0.2)';

    // Configure chart
    chart.setConfig({
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: `${ticker} Price`,
            data: closePrices,
            borderColor: trendColor,
            backgroundColor: fillColor,
            borderWidth: 2,
            fill: true,
            tension: 0.1,
            pointRadius: 0,
            pointHoverRadius: 0
          },
          {
            label: 'High',
            data: highPrices,
            borderColor: 'rgba(255, 255, 255, 0.2)',
            backgroundColor: 'transparent',
            borderWidth: 1,
            borderDash: [5, 5],
            fill: false,
            tension: 0.1,
            pointRadius: 0,
            pointHoverRadius: 0
          },
          {
            label: 'Low',
            data: lowPrices,
            borderColor: 'rgba(255, 255, 255, 0.2)',
            backgroundColor: 'transparent',
            borderWidth: 1,
            borderDash: [5, 5],
            fill: false,
            tension: 0.1,
            pointRadius: 0,
            pointHoverRadius: 0
          }
        ]
      },
      options: {
        responsive: true,
        plugins: {
          legend: {
            display: false
          },
          title: {
            display: true,
            text: `${ticker} - ${interval} Price Chart`,
            color: '#FFFFFF',
            font: {
              size: 16,
              weight: 'bold'
            }
          },
          annotation: {
            annotations: {
              line1: {
                type: 'line',
                yMin: firstPrice,
                yMax: firstPrice,
                borderColor: 'rgba(255, 255, 255, 0.5)',
                borderWidth: 1,
                borderDash: [10, 5]
              }
            }
          }
        },
        scales: {
          x: {
            type: 'time',
            time: {
              unit: interval === '15m' ? 'hour' : 'day',
              displayFormats: {
                hour: 'MMM D HH:mm',
                day: 'MMM D'
              }
            },
            ticks: {
              color: '#9E9E9E',
              maxTicksLimit: 8,
              font: {
                size: 10
              }
            },
            grid: {
              color: 'rgba(255, 255, 255, 0.1)',
              drawBorder: false
            }
          },
          y: {
            position: 'right',
            ticks: {
              display: false
            },
            grid: {
              color: 'rgba(255, 255, 255, 0.15)',
              drawBorder: false
            }
          }
        },
        interaction: {
          intersect: false,
          mode: 'index'
        }
      }
    });

    // Get chart as buffer
    const chartUrl = chart.getUrl();
    logger.info(`Generated chart URL: ${chartUrl.substring(0, 100)}...`);

    // Download the chart image
    const imageResponse = await axios.get(chartUrl, {
      responseType: 'arraybuffer',
      timeout: 15000 // 15 second timeout for image generation
    });

    return Buffer.from(imageResponse.data);
  } catch (error) {
    logger.error('Error generating chart with QuickChart:', error);
    throw new Error(`Failed to generate chart image: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Example usage and testing function
 */
export async function testChartGeneration(): Promise<void> {
  try {
    console.log('Testing chart generation...');
    
    // Test with different tickers and timeframes
    const tests = [
      { ticker: 'BTC', timeFrame: 60 },   // 1 hour
      { ticker: 'ETH', timeFrame: 180 },  // 3 hours
      { ticker: 'SOL', timeFrame: 30 }    // 30 minutes
    ];

    for (const test of tests) {
      console.log(`\nGenerating chart for ${test.ticker} (${test.timeFrame} minutes)...`);
      const buffer = await generateChartImage(test.ticker, test.timeFrame);
      console.log(`✓ Chart generated successfully! Buffer size: ${buffer.length} bytes`);
    }
    
    console.log('\n✓ All tests passed!');
  } catch (error) {
    console.error('✗ Test failed:', error);
    throw error;
  }
}


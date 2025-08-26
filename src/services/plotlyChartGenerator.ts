import puppeteer from "puppeteer";
import { writeFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";
import { geckoTerminalAPI } from "./geckoTerminalApi";
import { logger } from "../utils/logger";
import {
  formatPrice,
  getNetworkEmoji,
  getNetworkDisplayName,
} from "../utils/tokenUtils";

export interface ChartData {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ChartOptions {
  width?: number;
  height?: number;
  timeframe?: "minute" | "hour" | "day";
  periods?: number;
  showVolume?: boolean;
  title?: string;
  subtitle?: string;
  watermark?: string;
}

export interface ChartResult {
  imagePath: string;
  filename: string;
  chartData: ChartData[];
  priceChange: number;
  priceChangePercent: number;
  highestPrice: number;
  lowestPrice: number;
  totalVolume: number;
}

export class PlotlyChartGenerator {
  private readonly outputDir = "charts";
  private readonly defaultOptions: Required<ChartOptions> = {
    width: 1000,
    height: 700,
    timeframe: "hour",
    periods: 24,
    showVolume: true,
    title: "",
    subtitle: "",
    watermark: "ChainAlphaAI • Real-time onchain Alpha detection",
  };

  constructor() {
    // Ensure charts directory exists
    if (!existsSync(this.outputDir)) {
      mkdirSync(this.outputDir, { recursive: true });
    }
  }

  /**
   * Generate a beautiful crypto chart using Plotly.js
   */
  public async generateTokenChart(
    network: string,
    poolAddress: string,
    symbol: string,
    options: ChartOptions = {}
  ): Promise<ChartResult | null> {
    try {
      const config = { ...this.defaultOptions, ...options };

      logger.info(`🎨 Generating awesome chart for ${symbol} on ${network}...`);

      // Fetch OHLCV data
      const ohlcvData = await geckoTerminalAPI.getPoolOHLCV(
        network,
        poolAddress,
        config.timeframe,
        1, // aggregate
        undefined, // beforeTimestamp
        config.periods,
        "usd"
      );

      if (!ohlcvData || ohlcvData.length === 0) {
        logger.warn(`No OHLCV data available for ${symbol}`);
        return null;
      }

      // Convert to ChartData format
      const chartData: ChartData[] = ohlcvData
        .filter((candle) => candle && candle.length >= 6)
        .map((candle) => ({
          timestamp: candle[0] || 0,
          open: candle[1] || 0,
          high: candle[2] || 0,
          low: candle[3] || 0,
          close: candle[4] || 0,
          volume: candle[5] || 0,
        }))
        .filter((data) => data.timestamp > 0 && data.close > 0)
        .sort((a, b) => a.timestamp - b.timestamp);

      if (chartData.length < 2) {
        logger.warn(`Insufficient data points for ${symbol} chart`);
        return null;
      }

      // Calculate metrics
      const firstPrice = chartData[0]?.open || 0;
      const lastPrice = chartData[chartData.length - 1]?.close || 0;
      const priceChange = lastPrice - firstPrice;
      const priceChangePercent = (priceChange / firstPrice) * 100;
      const highestPrice = Math.max(...chartData.map((d) => d.high));
      const lowestPrice = Math.min(...chartData.map((d) => d.low));
      const totalVolume = chartData.reduce((sum, d) => sum + d.volume, 0);

      // Generate chart image
      const filename = `${symbol}_${network}_${Date.now()}.png`;
      const imagePath = join(this.outputDir, filename);

      await this.createPlotlyChart(
        chartData,
        imagePath,
        {
          ...config,
          title: config.title || `${symbol} Price Chart`,
          subtitle:
            config.subtitle ||
            `${this.formatTimeframe(
              config.timeframe
            )} • ${getNetworkDisplayName(network)}`,
        },
        symbol,
        network,
        priceChangePercent
      );

      return {
        imagePath,
        filename,
        chartData,
        priceChange,
        priceChangePercent,
        highestPrice,
        lowestPrice,
        totalVolume,
      };
    } catch (error) {
      logger.error(`Failed to generate awesome chart for ${symbol}:`, error);
      return null;
    }
  }

  /**
   * Create beautiful Plotly chart with Puppeteer
   */
  private async createPlotlyChart(
    data: ChartData[],
    outputPath: string,
    options: Required<ChartOptions>,
    tokenSymbol: string,
    network: string,
    priceChangePercent: number
  ): Promise<void> {
    let browser;
    try {
      // Launch Puppeteer browser with Railway-compatible settings
      const isRailway =
        process.env.RAILWAY_ENVIRONMENT || process.env.NIXPACKS_BUILD;
      const puppeteerOptions: any = {
        headless: true,
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
          "--no-first-run",
          "--disable-default-apps",
          "--disable-background-timer-throttling",
          "--disable-backgrounding-occluded-windows",
          "--disable-renderer-backgrounding",
        ],
      };

      // Use system Chromium in Railway
      if (isRailway) {
        puppeteerOptions.executablePath = "/nix/store/*/bin/chromium";
      }

      browser = await puppeteer.launch(puppeteerOptions);

      const page = await browser.newPage();
      await page.setViewport({ width: options.width, height: options.height });

      // Prepare data for Plotly
      const timestamps = data.map((d) => new Date(d.timestamp * 1000));
      const prices = data.map((d) => d.close);
      const volumes = data.map((d) => d.volume);
      const opens = data.map((d) => d.open);
      const highs = data.map((d) => d.high);
      const lows = data.map((d) => d.low);

      // Determine colors
      const isPositive = priceChangePercent >= 0;
      const primaryColor = isPositive ? "#26a69a" : "#ef5350";
      const fillColor = isPositive
        ? "rgba(38, 166, 154, 0.2)"
        : "rgba(239, 83, 80, 0.2)";
      const networkEmoji = getNetworkEmoji(network);

      // Create HTML with Plotly chart
      const html = `
<!DOCTYPE html>
<html>
<head>
    <script src="https://cdn.plot.ly/plotly-2.26.0.min.js"></script>
    <style>
        body {
            margin: 0;
            padding: 20px;
            background: linear-gradient(135deg, #0a0e1a 0%, #1a1e2e 100%);
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
        }
        .chart-container {
            width: 100%;
            height: 100vh;
            display: flex;
            flex-direction: column;
        }
        .header {
            color: #e0e0e0;
            text-align: center;
            margin-bottom: 10px;
        }
        .title {
            font-size: 24px;
            font-weight: bold;
            margin: 0;
        }
        .subtitle {
            font-size: 14px;
            color: #a0a0a0;
            margin: 5px 0;
        }
        .price-change {
            font-size: 18px;
            font-weight: bold;
            color: ${primaryColor};
            margin: 5px 0;
        }
        .watermark {
            position: absolute;
            bottom: 10px;
            right: 15px;
            color: #666666;
            font-size: 10px;
            opacity: 0.7;
        }
    </style>
</head>
<body>
    <div class="chart-container">
        <div class="header">
            <h1 class="title">${networkEmoji} ${options.title}</h1>
            <p class="subtitle">${options.subtitle}</p>
            <p class="price-change">${priceChangePercent >= 0 ? "+" : ""}${priceChangePercent.toFixed(2)}% • $${formatPrice(prices[prices.length - 1] || 0)}</p>
        </div>
        <div id="chart" style="flex: 1;"></div>
        <div class="watermark">${options.watermark}</div>
    </div>

    <script>
        const priceTrace = {
            x: ${JSON.stringify(timestamps)},
            y: ${JSON.stringify(prices)},
            type: 'scatter',
            mode: 'lines',
            name: '${tokenSymbol} Price',
            line: {
                color: '${primaryColor}',
                width: 3
            },
            fill: 'tonexty',
            fillcolor: '${fillColor}',
            yaxis: 'y'
        };

        const volumeTrace = {
            x: ${JSON.stringify(timestamps)},
            y: ${JSON.stringify(volumes)},
            type: 'bar',
            name: 'Volume',
            marker: {
                color: 'rgba(66, 66, 66, 0.6)'
            },
            yaxis: 'y2'
        };

        const candlestickTrace = {
            x: ${JSON.stringify(timestamps)},
            open: ${JSON.stringify(opens)},
            high: ${JSON.stringify(highs)},
            low: ${JSON.stringify(lows)},
            close: ${JSON.stringify(prices)},
            type: 'candlestick',
            name: '${tokenSymbol} OHLC',
            increasing: { line: { color: '#26a69a' } },
            decreasing: { line: { color: '#ef5350' } },
            yaxis: 'y',
            visible: false
        };

        const layout = {
            paper_bgcolor: 'rgba(0,0,0,0)',
            plot_bgcolor: 'rgba(0,0,0,0)',
            font: { color: '#e0e0e0', family: 'Segoe UI' },
            showlegend: ${options.showVolume},
            legend: {
                orientation: 'h',
                x: 0,
                y: 1.02,
                bgcolor: 'rgba(0,0,0,0)',
                font: { color: '#e0e0e0' }
            },
            xaxis: {
                gridcolor: '#2a2e3e',
                zerolinecolor: '#2a2e3e',
                color: '#a0a0a0',
                showgrid: true,
                type: 'date'
            },
            yaxis: {
                title: 'Price (USD)',
                titlefont: { color: '#e0e0e0' },
                gridcolor: '#2a2e3e',
                zerolinecolor: '#2a2e3e',
                color: '#a0a0a0',
                showgrid: true,
                side: 'left',
                tickformat: '$,.2f'
            },
            yaxis2: {
                title: 'Volume (USD)',
                titlefont: { color: '#666666' },
                gridcolor: 'rgba(0,0,0,0)',
                color: '#666666',
                side: 'right',
                overlaying: 'y',
                showgrid: false,
                tickformat: ',.0s'
            },
            margin: { l: 80, r: 80, t: 20, b: 60 },
            hovermode: 'x unified',
            hoverlabel: {
                bgcolor: '#1a1e2e',
                bordercolor: '#424242',
                font: { color: '#e0e0e0' }
            }
        };

        const traces = [priceTrace];
        if (${options.showVolume}) {
            traces.push(volumeTrace);
        }

        const config = {
            displayModeBar: false,
            responsive: true,
            staticPlot: true
        };

        Plotly.newPlot('chart', traces, layout, config);
    </script>
</body>
</html>`;

      // Set HTML content and wait for chart to render
      await page.setContent(html);
      await page.waitForSelector("#chart");
      await new Promise((resolve) => setTimeout(resolve, 2000)); // Wait for chart to fully render

      // Take screenshot
      const screenshot = await page.screenshot({
        fullPage: false,
        clip: {
          x: 0,
          y: 0,
          width: options.width,
          height: options.height,
        },
      });

      // Write screenshot to file
      writeFileSync(outputPath, screenshot);

      logger.info(`🎨 Awesome chart saved to ${outputPath}`);
    } catch (error) {
      logger.error("Error creating Plotly chart:", error);
      throw error;
    } finally {
      if (browser) {
        await browser.close();
      }
    }
  }

  /**
   * Generate a surge visualization chart
   */
  public async generateSurgeChart(
    network: string,
    poolAddress: string,
    symbol: string,
    surgeData: {
      startTime: Date;
      endTime: Date;
      startPrice: number;
      currentPrice: number;
      percentChange: number;
    }
  ): Promise<ChartResult | null> {
    try {
      // Calculate timeframe based on surge duration
      const durationHours =
        (surgeData.endTime.getTime() - surgeData.startTime.getTime()) /
        (1000 * 60 * 60);
      const timeframe =
        durationHours <= 2 ? "minute" : durationHours <= 48 ? "hour" : "day";
      const periods =
        timeframe === "minute" ? 120 : timeframe === "hour" ? 48 : 30;

      const chartOptions: ChartOptions = {
        width: 1200,
        height: 800,
        timeframe,
        periods,
        showVolume: true,
        title: `🚀 ${symbol} ${surgeData.percentChange >= 0 ? "SURGE" : "DROP"} ALERT`,
        subtitle: `${
          surgeData.percentChange >= 0 ? "+" : ""
        }${surgeData.percentChange.toFixed(
          2
        )}% detected on ${getNetworkDisplayName(network)} ${getNetworkEmoji(network)}`,
        watermark: "ChainAlphaAI • Real-time onchain Alpha detection",
      };

      return await this.generateTokenChart(
        network,
        poolAddress,
        symbol,
        chartOptions
      );
    } catch (error) {
      logger.error(`Failed to generate surge chart for ${symbol}:`, error);
      return null;
    }
  }

  /**
   * Format timeframe for display
   */
  private formatTimeframe(timeframe: string): string {
    switch (timeframe) {
      case "minute":
        return "1m";
      case "hour":
        return "1h";
      case "day":
        return "1d";
      default:
        return timeframe;
    }
  }

  /**
   * Clean up old chart files
   */
  public cleanupOldCharts(maxAgeHours = 24): void {
    try {
      const now = Date.now();
      const maxAge = maxAgeHours * 60 * 60 * 1000;

      if (existsSync(this.outputDir)) {
        const fs = require("fs");
        const files = fs.readdirSync(this.outputDir);

        files.forEach((file: string) => {
          const filePath = join(this.outputDir, file);
          const stats = fs.statSync(filePath);

          if (now - stats.mtime.getTime() > maxAge) {
            fs.unlinkSync(filePath);
            logger.info(`Cleaned up old chart: ${file}`);
          }
        });
      }
    } catch (error) {
      logger.warn("Failed to cleanup old charts:", error);
    }
  }
}

// Singleton instance
export const plotlyChartGenerator = new PlotlyChartGenerator();

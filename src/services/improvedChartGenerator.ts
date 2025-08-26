// Optional Chart.js imports with error handling
let ChartJSNodeCanvas: any;
let Chart: any;
let ChartConfiguration: any;
let registerables: any;

try {
  const chartjsNodeCanvas = require("chartjs-node-canvas");
  ChartJSNodeCanvas = chartjsNodeCanvas.ChartJSNodeCanvas;

  const chartjs = require("chart.js");
  Chart = chartjs.Chart;
  ChartConfiguration = chartjs.ChartConfiguration;
  registerables = chartjs.registerables;

  require("chartjs-adapter-date-fns");

  // Register Chart.js components if available
  if (Chart && registerables) {
    Chart.register(...registerables);
  }
} catch (error) {
  const isRailway =
    process.env.RAILWAY_ENVIRONMENT || process.env.NIXPACKS_BUILD;
  if (!isRailway) {
    console.warn(
      "⚠️ Chart.js dependencies not available:",
      error instanceof Error ? error.message : "Unknown error"
    );
  } else {
    console.log(
      "📊 Chart.js disabled in Railway environment (optional dependency)"
    );
  }
}
import { writeFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";
import { geckoTerminalAPI } from "./geckoTerminalApi";
import { logger } from "../utils/logger";
import { formatPrice } from "../utils/tokenUtils";

// Chart.js components are registered above in the try-catch block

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

export class ImprovedChartGenerator {
  private readonly outputDir = "charts";
  private readonly defaultOptions: Required<ChartOptions> = {
    width: 900,
    height: 600,
    timeframe: "hour",
    periods: 24,
    showVolume: true,
    title: "",
    subtitle: "",
    watermark: "ChainAlphaAI • Real-time onchain Alpha detection",
  };

  private chartJSNodeCanvas: any;

  constructor() {
    // Ensure charts directory exists
    if (!existsSync(this.outputDir)) {
      mkdirSync(this.outputDir, { recursive: true });
    }

    try {
      // Check if Chart.js dependencies are available
      if (!ChartJSNodeCanvas) {
        logger.warn(
          "📊 Chart.js dependencies not available, charts will be disabled"
        );
        this.chartJSNodeCanvas = null;
        return;
      }

      // Initialize ChartJS Node Canvas with error handling for Railway
      this.chartJSNodeCanvas = new ChartJSNodeCanvas({
        width: this.defaultOptions.width,
        height: this.defaultOptions.height,
        backgroundColour: "#0a0e1a", // Dark background
        chartCallback: (ChartJS: any) => {
          ChartJS.defaults.color = "#e0e0e0"; // Light text
          ChartJS.defaults.borderColor = "#1a1e2e"; // Grid color
          ChartJS.defaults.backgroundColor = "#0a0e1a"; // Background
          ChartJS.defaults.font = {
            family: "Arial, sans-serif",
            size: 12,
          };
        },
      });
      logger.info("✅ Chart.js initialized successfully");
    } catch (error) {
      logger.error("❌ Failed to initialize Chart.js:", error);
      logger.warn("📊 Chart generation will be disabled");
      this.chartJSNodeCanvas = null;
      // Don't throw error, allow app to continue without charts
    }
  }

  /**
   * Generate a price chart for a specific token/pool using Chart.js
   */
  public async generateTokenChart(
    network: string,
    poolAddress: string,
    symbol: string,
    options: ChartOptions = {}
  ): Promise<ChartResult | null> {
    try {
      // Check if Chart.js is available
      if (!this.chartJSNodeCanvas) {
        logger.warn(`Chart generation unavailable for ${symbol}, skipping...`);
        return null;
      }
      const config = { ...this.defaultOptions, ...options };

      logger.info(`Generating improved chart for ${symbol} on ${network}...`);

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

      // Update canvas size if different from default
      if (
        config.width !== this.defaultOptions.width ||
        config.height !== this.defaultOptions.height
      ) {
        this.chartJSNodeCanvas = new ChartJSNodeCanvas({
          width: config.width,
          height: config.height,
          backgroundColour: "#0a0e1a",
          chartCallback: (ChartJS: any) => {
            ChartJS.defaults.color = "#e0e0e0";
            ChartJS.defaults.borderColor = "#1a1e2e";
            ChartJS.defaults.backgroundColor = "#0a0e1a";
            ChartJS.defaults.font = {
              family: "Arial, sans-serif",
              size: 12,
            };
          },
        });
      }

      await this.drawChart(
        chartData,
        imagePath,
        {
          ...config,
          title: config.title || `${symbol} Price Chart`,
          subtitle:
            config.subtitle ||
            `${this.formatTimeframe(
              config.timeframe
            )} • ${network.toUpperCase()}`,
        },
        symbol,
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
      logger.error(`Failed to generate improved chart for ${symbol}:`, error);
      return null;
    }
  }

  /**
   * Draw the chart using Chart.js
   */
  private async drawChart(
    data: ChartData[],
    outputPath: string,
    options: Required<ChartOptions>,
    tokenSymbol: string,
    priceChangePercent: number
  ): Promise<void> {
    try {
      // Prepare data for Chart.js
      const labels = data.map((d) => new Date(d.timestamp * 1000));
      const prices = data.map((d) => d.close);
      const volumes = data.map((d) => d.volume);

      // Determine colors based on price change
      const isPositive = priceChangePercent >= 0;
      const primaryColor = isPositive ? "#26a69a" : "#ef5350";
      const volumeColor = "#424242";

      // Create Chart.js configuration
      const chartConfig: any = {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              label: `${tokenSymbol} Price`,
              data: prices,
              borderColor: primaryColor,
              backgroundColor: primaryColor + "20",
              borderWidth: 3,
              fill: true,
              tension: 0.1,
              pointRadius: 0,
              pointHoverRadius: 4,
              yAxisID: "price",
            },
            ...(options.showVolume
              ? [
                  {
                    label: "Volume",
                    data: volumes,
                    type: "bar" as const,
                    backgroundColor: volumeColor + "60",
                    borderColor: volumeColor,
                    borderWidth: 1,
                    yAxisID: "volume",
                    order: 1,
                  },
                ]
              : []),
          ],
        },
        options: {
          responsive: false,
          animation: false,
          interaction: {
            intersect: false,
            mode: "index",
          },
          plugins: {
            title: {
              display: true,
              text: [options.title, options.subtitle],
              color: "#e0e0e0",
              font: {
                size: 16,
                weight: "bold",
              },
              padding: 20,
            },
            legend: {
              display: options.showVolume,
              position: "top",
              labels: {
                color: "#e0e0e0",
                usePointStyle: true,
                padding: 20,
              },
            },
            tooltip: {
              backgroundColor: "#1a1e2e",
              titleColor: "#e0e0e0",
              bodyColor: "#e0e0e0",
              borderColor: "#424242",
              borderWidth: 1,
              callbacks: {
                label: (context: any) => {
                  if (context.datasetIndex === 0) {
                    return `Price: ${formatPrice(context.parsed.y)}`;
                  } else {
                    return `Volume: $${context.parsed.y.toLocaleString()}`;
                  }
                },
              },
            },
          },
          scales: {
            x: {
              type: "time",
              time: {
                displayFormats: {
                  minute: "HH:mm",
                  hour: "MMM dd HH:mm",
                  day: "MMM dd",
                },
              },
              border: {
                display: false,
              },
              grid: {
                color: "#1a1e2e",
              },
              ticks: {
                color: "#a0a0a0",
                maxTicksLimit: 8,
              },
            },
            price: {
              type: "linear",
              display: true,
              position: "left",
              border: {
                display: false,
              },
              grid: {
                color: "#1a1e2e",
              },
              ticks: {
                color: "#a0a0a0",
                callback: (value: any) => formatPrice(Number(value)),
              },
            },
            ...(options.showVolume
              ? {
                  volume: {
                    type: "linear" as const,
                    display: true,
                    position: "right" as const,
                    max: Math.max(...volumes) * 4, // Scale volume to 25% of chart height
                    grid: {
                      drawOnChartArea: false,
                    },
                    ticks: {
                      color: "#a0a0a0",
                      callback: (value: any) => {
                        const num = Number(value);
                        if (num >= 1000000) {
                          return `$${(num / 1000000).toFixed(1)}M`;
                        } else if (num >= 1000) {
                          return `$${(num / 1000).toFixed(1)}K`;
                        }
                        return `$${num.toFixed(0)}`;
                      },
                    },
                  },
                }
              : {}),
          },
          layout: {
            padding: {
              left: 10,
              right: 10,
              top: 10,
              bottom: 40, // Space for watermark
            },
          },
        },
        plugins: [
          {
            id: "watermark",
            afterDraw: (chart: any) => {
              const ctx = chart.ctx;
              ctx.save();
              ctx.globalAlpha = 0.3;
              ctx.fillStyle = "#666666";
              ctx.font = "10px Arial";
              ctx.textAlign = "right";
              ctx.fillText(
                options.watermark,
                chart.width - 15,
                chart.height - 15
              );
              ctx.restore();
            },
          },
          {
            id: "priceChange",
            afterDraw: (chart: any) => {
              const ctx = chart.ctx;
              ctx.save();
              ctx.fillStyle = primaryColor;
              ctx.font = "bold 14px Arial";
              ctx.textAlign = "right";
              const changeText = `${priceChangePercent >= 0 ? "+" : ""}${priceChangePercent.toFixed(2)}%`;
              ctx.fillText(changeText, chart.width - 20, 40);
              ctx.restore();
            },
          },
        ],
      };

      // Generate the chart
      const imageBuffer =
        await this.chartJSNodeCanvas.renderToBuffer(chartConfig);
      writeFileSync(outputPath, imageBuffer);

      logger.info(`Improved chart saved to ${outputPath}`);
    } catch (error) {
      logger.error("Error drawing improved chart:", error);
      throw error;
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
        width: 1000,
        height: 700,
        timeframe,
        periods,
        showVolume: true,
        title: `🚀 ${symbol}`,
        subtitle: `${
          surgeData.percentChange >= 0 ? "+" : ""
        }${surgeData.percentChange.toFixed(
          2
        )}% surge detected on ${network.toUpperCase()}`,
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
}

// Singleton instance
export const improvedChartGenerator = new ImprovedChartGenerator();

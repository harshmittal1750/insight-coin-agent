import axios from "axios";
import { SurgeDetection } from "../types";
import { logger } from "../utils/logger";

export interface ChartConfig {
  type: "price" | "volume" | "technical" | "heatmap";
  timeframe: "1h" | "4h" | "1d" | "1w";
  indicators: string[];
  theme: "dark" | "light";
  watermark?: string;
}

export interface GeneratedChart {
  url: string;
  type: string;
  caption: string;
  metadata: {
    timeframe: string;
    indicators: string[];
    generated_at: Date;
  };
}

export class ChartGenerator {
  private readonly tradingViewApiKey: string | undefined;
  private readonly quickChartApiKey: string | undefined;

  constructor() {
    this.tradingViewApiKey = process.env.TRADINGVIEW_API_KEY;
    this.quickChartApiKey = process.env.QUICKCHART_API_KEY;
  }

  /**
   * Generate a price chart with technical indicators
   */
  public async generatePriceChart(
    surge: SurgeDetection,
    config: ChartConfig
  ): Promise<GeneratedChart> {
    try {
      logger.info(`Generating ${config.type} chart for ${surge.token.symbol}`);

      // For demo purposes, we'll use QuickChart API
      // In production, integrate with TradingView or similar
      const chartUrl = await this.createQuickChart(surge, config);

      return {
        url: chartUrl,
        type: config.type,
        caption: this.generateCaption(surge, config),
        metadata: {
          timeframe: config.timeframe,
          indicators: config.indicators,
          generated_at: new Date(),
        },
      };
    } catch (error) {
      logger.error(
        `Failed to generate chart for ${surge.token.symbol}:`,
        error
      );
      throw error;
    }
  }

  /**
   * Create chart using QuickChart API (free tier available)
   */
  private async createQuickChart(
    surge: SurgeDetection,
    config: ChartConfig
  ): Promise<string> {
    const chartConfig = {
      type: "line",
      data: {
        labels: this.generateTimeLabels(config.timeframe),
        datasets: [
          {
            label: `${surge.token.symbol} Price`,
            data: this.generateSamplePriceData(surge),
            borderColor: "#00ff88",
            backgroundColor: "rgba(0, 255, 136, 0.1)",
            borderWidth: 2,
            fill: true,
          },
        ],
      },
      options: {
        responsive: true,
        plugins: {
          title: {
            display: true,
            text: `${surge.token.symbol} - ${surge.surgePercentage.toFixed(
              2
            )}% Surge`,
            color: config.theme === "dark" ? "#ffffff" : "#000000",
          },
          legend: {
            labels: {
              color: config.theme === "dark" ? "#ffffff" : "#000000",
            },
          },
        },
        scales: {
          y: {
            ticks: {
              color: config.theme === "dark" ? "#ffffff" : "#000000",
            },
            grid: {
              color: config.theme === "dark" ? "#333333" : "#cccccc",
            },
          },
          x: {
            ticks: {
              color: config.theme === "dark" ? "#ffffff" : "#000000",
            },
            grid: {
              color: config.theme === "dark" ? "#333333" : "#cccccc",
            },
          },
        },
      },
    };

    const quickChartUrl = `https://quickchart.io/chart?c=${encodeURIComponent(
      JSON.stringify(chartConfig)
    )}`;

    // Add watermark if specified
    if (config.watermark) {
      return `${quickChartUrl}&watermark=${encodeURIComponent(
        config.watermark
      )}`;
    }

    return quickChartUrl;
  }

  /**
   * Generate sample price data (in production, fetch real historical data)
   */
  private generateSamplePriceData(surge: SurgeDetection): number[] {
    const currentPrice = surge.token.current_price;
    const surgeAmount = (surge.surgePercentage / 100) * currentPrice;
    const startPrice = currentPrice - surgeAmount;

    // Generate realistic price movement
    const dataPoints = 20;
    const data: number[] = [];

    for (let i = 0; i < dataPoints; i++) {
      const progress = i / (dataPoints - 1);
      const basePrice = startPrice + surgeAmount * progress;

      // Add some realistic volatility
      const volatility = basePrice * 0.02 * (Math.random() - 0.5);
      data.push(basePrice + volatility);
    }

    // Ensure the last point is the current price
    data[data.length - 1] = currentPrice;

    return data;
  }

  /**
   * Generate time labels for chart
   */
  private generateTimeLabels(timeframe: string): string[] {
    const labels: string[] = [];
    const now = new Date();
    const intervals = 20;

    let stepMs: number;
    switch (timeframe) {
      case "1h":
        stepMs = 3 * 60 * 1000; // 3 minutes
        break;
      case "4h":
        stepMs = 12 * 60 * 1000; // 12 minutes
        break;
      case "1d":
        stepMs = 72 * 60 * 1000; // 72 minutes
        break;
      case "1w":
        stepMs = 504 * 60 * 1000; // ~8.4 hours
        break;
      default:
        stepMs = 3 * 60 * 1000;
    }

    for (let i = intervals - 1; i >= 0; i--) {
      const time = new Date(now.getTime() - i * stepMs);
      labels.push(
        time.toLocaleTimeString("en-US", {
          hour: "2-digit",
          minute: "2-digit",
        })
      );
    }

    return labels;
  }

  /**
   * Generate caption for the chart
   */
  private generateCaption(surge: SurgeDetection, config: ChartConfig): string {
    let caption = `📊 $${
      surge.token.symbol
    } ${config.type.toUpperCase()} Analysis\n`;
    caption += `🚀 +${surge.surgePercentage.toFixed(2)}% surge detected\n`;
    caption += `💰 Current: $${surge.token.current_price.toLocaleString()}\n`;
    caption += `⏰ Timeframe: ${config.timeframe}\n`;

    if (config.indicators.length > 0) {
      caption += `📈 Indicators: ${config.indicators.join(", ")}\n`;
    }

    return caption;
  }

  /**
   * Generate multiple chart types for comprehensive analysis
   */
  public async generateChartSuite(
    surge: SurgeDetection
  ): Promise<GeneratedChart[]> {
    const charts: GeneratedChart[] = [];

    const configs: ChartConfig[] = [
      {
        type: "price",
        timeframe: "4h",
        indicators: ["RSI", "Volume"],
        theme: "dark",
        watermark: "@YourTwitterHandle",
      },
      {
        type: "volume",
        timeframe: "1h",
        indicators: ["Volume Profile"],
        theme: "dark",
        watermark: "@YourTwitterHandle",
      },
    ];

    for (const config of configs) {
      try {
        const chart = await this.generatePriceChart(surge, config);
        charts.push(chart);

        // Small delay between requests
        await this.delay(500);
      } catch (error) {
        logger.warn(`Failed to generate ${config.type} chart:`, error);
      }
    }

    return charts;
  }

  /**
   * Create a correlation heatmap
   */
  public async generateCorrelationHeatmap(tokens: string[]): Promise<string> {
    // This would integrate with real market data APIs
    // For now, return a placeholder
    const heatmapConfig = {
      type: "matrix",
      data: {
        datasets: [
          {
            label: "Token Correlations",
            data: this.generateCorrelationData(tokens),
            backgroundColor: function (context: any) {
              const value = context.parsed.v;
              return value > 0.5
                ? "#ff6b6b"
                : value > 0
                ? "#4ecdc4"
                : "#45b7d1";
            },
          },
        ],
      },
      options: {
        responsive: true,
        plugins: {
          title: {
            display: true,
            text: "Crypto Correlation Matrix",
            color: "#ffffff",
          },
        },
      },
    };

    return `https://quickchart.io/chart?c=${encodeURIComponent(
      JSON.stringify(heatmapConfig)
    )}`;
  }

  /**
   * Generate sample correlation data
   */
  private generateCorrelationData(tokens: string[]): any[] {
    const data: any[] = [];

    for (let i = 0; i < tokens.length; i++) {
      for (let j = 0; j < tokens.length; j++) {
        data.push({
          x: tokens[i],
          y: tokens[j],
          v: i === j ? 1 : Math.random() * 2 - 1, // -1 to 1 correlation
        });
      }
    }

    return data;
  }

  private async delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export const chartGenerator = new ChartGenerator();

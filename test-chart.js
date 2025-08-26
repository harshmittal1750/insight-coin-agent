const {
  plotlyChartGenerator,
} = require("./dist/services/plotlyChartGenerator");

async function testChart() {
  console.log("🧪 Testing Plotly chart generation...");

  try {
    // Create a simple test chart with mock data
    const mockChartData = [
      {
        timestamp: Date.now() / 1000 - 3600 * 24,
        open: 100,
        high: 110,
        low: 95,
        close: 105,
        volume: 1000000,
      },
      {
        timestamp: Date.now() / 1000 - 3600 * 18,
        open: 105,
        high: 120,
        low: 100,
        close: 115,
        volume: 1200000,
      },
      {
        timestamp: Date.now() / 1000 - 3600 * 12,
        open: 115,
        high: 125,
        low: 110,
        close: 120,
        volume: 1500000,
      },
      {
        timestamp: Date.now() / 1000 - 3600 * 6,
        open: 120,
        high: 135,
        low: 118,
        close: 130,
        volume: 1800000,
      },
      {
        timestamp: Date.now() / 1000,
        open: 130,
        high: 140,
        low: 125,
        close: 135,
        volume: 2000000,
      },
    ];

    // Mock the geckoTerminalAPI for testing
    const originalGetPoolOHLCV = require("./dist/services/geckoTerminalApi")
      .geckoTerminalAPI.getPoolOHLCV;
    require("./dist/services/geckoTerminalApi").geckoTerminalAPI.getPoolOHLCV =
      async () => {
        return mockChartData.map((d) => [
          d.timestamp,
          d.open,
          d.high,
          d.low,
          d.close,
          d.volume,
        ]);
      };

    const result = await plotlyChartGenerator.generateTokenChart(
      "solana",
      "test_pool_address",
      "TEST",
      {
        width: 800,
        height: 600,
        title: "TEST Token Chart",
        subtitle: "Test Chart Generation",
      }
    );

    if (result) {
      console.log("✅ Chart generated successfully!");
      console.log(`📁 File: ${result.imagePath}`);
      console.log(`📊 Price change: ${result.priceChangePercent.toFixed(2)}%`);
    } else {
      console.log("❌ Chart generation failed");
    }

    // Restore original function
    require("./dist/services/geckoTerminalApi").geckoTerminalAPI.getPoolOHLCV =
      originalGetPoolOHLCV;
  } catch (error) {
    console.error("❌ Test failed:", error);
  }
}

testChart();

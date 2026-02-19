import fs from 'fs/promises';
import path from 'path';
import { generateChartImage } from '../services/chartGenerator';
import { logger } from '../utils/logger';

/**
 * Test script for the chart generator
 * This demonstrates how to use generateChartImage and save the result
 */
async function main() {
  try {
    console.log('🚀 Starting chart generation test...\n');

    // Test Case 1: Short timeframe (uses 15m interval)
    console.log('📊 Test 1: BTC with 60-minute timeframe (should use 15m interval)');
    const btcBuffer = await generateChartImage('BTC', 60);
    const btcPath = path.join(process.cwd(), 'charts', 'test_chart_btc_60m.png');
    await fs.mkdir(path.dirname(btcPath), { recursive: true });
    await fs.writeFile(btcPath, btcBuffer);
    console.log(`✅ Saved BTC chart to: ${btcPath}`);
    console.log(`   Buffer size: ${btcBuffer.length} bytes\n`);

    // Test Case 2: Longer timeframe (uses 1h interval)
    console.log('📊 Test 2: ETH with 180-minute timeframe (should use 1h interval)');
    const ethBuffer = await generateChartImage('ETH', 180);
    const ethPath = path.join(process.cwd(), 'charts', 'test_chart_eth_180m.png');
    await fs.writeFile(ethPath, ethBuffer);
    console.log(`✅ Saved ETH chart to: ${ethPath}`);
    console.log(`   Buffer size: ${ethBuffer.length} bytes\n`);

    // Test Case 3: Alternative ticker format
    console.log('📊 Test 3: SOL with 30-minute timeframe');
    const solBuffer = await generateChartImage('SOL', 30);
    const solPath = path.join(process.cwd(), 'charts', 'test_chart_sol_30m.png');
    await fs.writeFile(solPath, solBuffer);
    console.log(`✅ Saved SOL chart to: ${solPath}`);
    console.log(`   Buffer size: ${solBuffer.length} bytes\n`);

    // Test Case 4: Save as test_chart.png (as requested)
    console.log('📊 Test 4: Generating final test chart for BTC');
    const testBuffer = await generateChartImage('BTC', 120);
    const testPath = path.join(process.cwd(), 'test_chart.png');
    await fs.writeFile(testPath, testBuffer);
    console.log(`✅ Saved test chart to: ${testPath}`);
    console.log(`   Buffer size: ${testBuffer.length} bytes\n`);

    console.log('🎉 All tests completed successfully!');
    console.log('\n📁 Generated files:');
    console.log(`   - ${btcPath}`);
    console.log(`   - ${ethPath}`);
    console.log(`   - ${solPath}`);
    console.log(`   - ${testPath}`);

  } catch (error) {
    console.error('❌ Test failed:', error);
    logger.error('Chart generation test failed:', error);
    process.exit(1);
  }
}

// Example of how to use in your surge detection code
export async function exampleSurgeAlertWithChart(ticker: string, surgePercentage: number) {
  try {
    console.log(`🚨 Surge Alert: ${ticker} is up ${surgePercentage}%`);
    
    // Generate chart for the surge timeframe (e.g., last 60 minutes)
    const chartBuffer = await generateChartImage(ticker, 60);
    
    // Save or use the chart buffer
    // In your actual implementation, you would attach this to a tweet
    const chartPath = path.join(process.cwd(), 'charts', `surge_${ticker}_${Date.now()}.png`);
    await fs.mkdir(path.dirname(chartPath), { recursive: true });
    await fs.writeFile(chartPath, chartBuffer);
    
    console.log(`📊 Chart saved for ${ticker} surge alert: ${chartPath}`);
    
    return chartBuffer;
  } catch (error) {
    console.error(`Failed to generate chart for ${ticker}:`, error);
    throw error;
  }
}

// Run the test
if (require.main === module) {
  main().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}


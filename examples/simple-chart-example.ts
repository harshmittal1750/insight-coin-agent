/**
 * Simple standalone example of generating a crypto chart
 * This file can be run directly without any complex setup
 */

import { generateChartImage } from '../src/services/chartGenerator';
import fs from 'fs/promises';
import path from 'path';

async function main() {
  console.log('🚀 Simple Chart Generation Example\n');
  
  try {
    // Example 1: Generate a Bitcoin chart for the last hour
    console.log('📊 Generating BTC chart (60 minutes)...');
    const btcBuffer = await generateChartImage('BTC', 60);
    const btcPath = path.join(process.cwd(), 'test_chart.png');
    await fs.writeFile(btcPath, btcBuffer);
    console.log(`✅ Saved BTC chart to: ${btcPath}`);
    console.log(`   Size: ${(btcBuffer.length / 1024).toFixed(2)} KB\n`);
    
    // Example 2: Generate an Ethereum chart for 3 hours
    console.log('📊 Generating ETH chart (180 minutes)...');
    const ethBuffer = await generateChartImage('ETH', 180);
    const ethPath = path.join(process.cwd(), 'eth_chart.png');
    await fs.writeFile(ethPath, ethBuffer);
    console.log(`✅ Saved ETH chart to: ${ethPath}`);
    console.log(`   Size: ${(ethBuffer.length / 1024).toFixed(2)} KB\n`);
    
    // Example 3: Demonstrate how you'd use it in a surge alert
    console.log('🚨 Simulating surge alert with chart...');
    const surgeData = {
      ticker: 'SOL',
      percentChange: 15.5,
      currentPrice: 123.45,
      timeFrame: 60
    };
    
    const chartBuffer = await generateChartImage(surgeData.ticker, surgeData.timeFrame);
    const surgePath = path.join(process.cwd(), `surge_${surgeData.ticker}.png`);
    await fs.writeFile(surgePath, chartBuffer);
    
    console.log(`✅ Generated surge alert chart for ${surgeData.ticker}`);
    console.log(`   Price: $${surgeData.currentPrice}`);
    console.log(`   Change: +${surgeData.percentChange}%`);
    console.log(`   Chart saved to: ${surgePath}\n`);
    
    console.log('🎉 All examples completed successfully!');
    console.log('\n📁 Generated files:');
    console.log(`   - ${btcPath}`);
    console.log(`   - ${ethPath}`);
    console.log(`   - ${surgePath}`);
    
  } catch (error) {
    console.error('❌ Error:', error);
    process.exit(1);
  }
}

// Run the example
main();


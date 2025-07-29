#!/bin/bash

# Railway build script for crypto surge detection bot
echo "🚄 Starting Railway build process..."

# Set environment variables for build
export NODE_ENV=production
export NPM_CONFIG_PRODUCTION=false

# Clean any existing build
echo "🧹 Cleaning previous build..."
rm -rf dist
rm -rf node_modules/.cache

# Install all dependencies (including devDependencies for build tools)
echo "📦 Installing dependencies..."
npm ci --include=dev

# Build TypeScript
echo "🔨 Building TypeScript..."
npm run build

# Verify build completed
if [ -d "dist" ] && [ -f "dist/index.js" ]; then
    echo "✅ Build completed successfully!"
    echo "📁 Generated files:"
    ls -la dist/
else
    echo "❌ Build failed - dist directory or index.js not found"
    exit 1
fi

echo "🎉 Railway build process completed!" 
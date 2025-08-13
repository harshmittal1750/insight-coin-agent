# Use Node.js 18 LTS with full system
FROM node:18

# Set working directory
WORKDIR /app

# Install system dependencies required for canvas
RUN apt-get update && apt-get install -y \
    python3 \
    python3-pip \
    build-essential \
    libcairo2-dev \
    libpango1.0-dev \
    libjpeg-dev \
    libgif-dev \
    librsvg2-dev \
    && rm -rf /var/lib/apt/lists/*

# Create logs directory
RUN mkdir -p logs state

# Copy package files
COPY package*.json ./
COPY tsconfig.json ./

# Install all dependencies (including TypeScript for building)
RUN npm ci

# Copy source code
COPY src/ ./src/

# Build the application (TypeScript compilation)
RUN npm run build

# Clean up dev dependencies after build to reduce image size
RUN npm prune --production

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S botuser -u 1001

# Set ownership of directories
RUN chown -R botuser:nodejs /app/logs /app/state

# Switch to non-root user
USER botuser

# Expose port for health checks
EXPOSE 3000

# Health check
HEALTHCHECK --interval=60s --timeout=10s --start-period=30s --retries=3 \
  CMD curl -f http://localhost:3000/health || exit 1

# Default command
CMD ["npm", "start"] 
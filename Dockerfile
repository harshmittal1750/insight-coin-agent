# Use Node.js 18 LTS
FROM node:18-alpine

# Set working directory
WORKDIR /app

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
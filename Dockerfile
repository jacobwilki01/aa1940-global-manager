# One image: the .NET 10 API serving both React builds (player at /, admin at /admin/).
# Build from this folder:  docker build -t aa40 .

# 1. Frontends
FROM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
COPY web/shared/package.json shared/
COPY web/admin/package.json admin/
COPY web/player/package.json player/
RUN npm ci
COPY web/ ./
RUN npm run build

# 2. API
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS api
WORKDIR /src
COPY global.json ./
COPY server/Aa40.Api/Aa40.Api.csproj server/Aa40.Api/
RUN dotnet restore server/Aa40.Api/Aa40.Api.csproj
COPY server/Aa40.Api/ server/Aa40.Api/
RUN dotnet publish server/Aa40.Api/Aa40.Api.csproj -c Release --no-restore -o /out /p:UseAppHost=false

# 3. Runtime: small, no shell, runs as a non-root user
FROM mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled
WORKDIR /app
COPY --from=api /out ./
COPY --from=web /web/player/dist ./wwwroot/
COPY --from=web /web/admin/dist ./wwwroot/admin/
# PORT: hosts like Render set it themselves; on Vercel set PORT=8080 in the project's environment variables.
# DATA_DIR: only used without Upstash, and wiped whenever the container restarts.
ENV PORT=8080 DATA_DIR=/tmp/aa40-data DOTNET_EnableDiagnostics=0
EXPOSE 8080
ENTRYPOINT ["dotnet", "Aa40.Api.dll"]

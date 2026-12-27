export const LABELS = {
  development: { text: "Development", badge: "secondary" },
  staging: { text: "Staging", badge: "warning" },
  production: { text: "Production", badge: "error" },
} as const;
export const ENGINES = { postgres: "PostgreSQL", mongodb: "MongoDB", redis: "Redis" } as const;

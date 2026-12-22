/** Set this to run the tests that need Redis. CI does. */
export const redisUrl: string | undefined = process.env.TEST_REDIS_URL;

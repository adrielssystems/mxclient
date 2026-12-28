import postgres from 'postgres';

const auctionsSql = postgres(process.env.AUCTIONS_DATABASE_URL || '', {
  ssl: process.env.AUCTIONS_DATABASE_URL?.includes('sslmode=disable') ? false : (process.env.AUCTIONS_DATABASE_URL?.includes('localhost') ? false : 'require'),
});

export default auctionsSql;

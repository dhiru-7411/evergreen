// Places the link finder looks for tutorials. All are public feeds that need
// no account. Every channel id was checked against the channel's own name.
const YOUTUBE_CHANNELS = [
  ['freeCodeCamp.org', 'UC8butISFwT-Wl7EV0hUK0BQ'],
  ['Fireship', 'UCsBjURrPoezykLs9EqgamOA'],
  ['Traversy Media', 'UC29ju8bIPH5as8OGnQzwJyA'],
  ['Net Ninja', 'UCW5YeuERMmlnqo4oq8vwUpg'],
  ['Web Dev Simplified', 'UCFbNIlppjAuEX4znoulh0Cw'],
  ['Corey Schafer', 'UCCezIgC97PvUuR4_gbFUs5g'],
  ['TechWorld with Nana', 'UCdngmbVKX1Tgre699-XLlUA'],
  ['Programming with Mosh', 'UCWv7vMbMWH4-V0ZXdmDpPBA'],
  ['Alex The Analyst', 'UC7cs8q-gJRlGwj4A8OmCmXg'],
  ['Jack Herrington', 'UC6vRUjYqDuoUsYsku86Lrsw'],
  ['ArjanCodes', 'UCVhQ2NnY5Rskt6UjCUkJ_DA'],
  ['Amigoscode', 'UC2KfmYEM4KCuA1ZurravgYw'],
  ['Bro Code', 'UC4SVo0Ue36XCfOyb5Lh1viQ'],
  ['Luke Barousse', 'UCLLw7jmFsvfIVaUFsLs8mlQ'],
  ['ByteByteGo', 'UCZgt6AzoyjslHTC9dz0UoTw'],
  ['Academind', 'UCSJbGtTlrDami-tDGPUV9-w'],
  ['Codevolution', 'UC80PWRj_ZU8Zu0HSMNVwKWw'],
].map(([name, id]) => ({ name, url: `https://www.youtube.com/feeds/videos.xml?channel_id=${id}` }));

// Tutorial sites that publish across many topics; titles decide what matches.
const SITE_FEEDS = [
  ['Real Python', 'https://realpython.com/atom.xml'],
  ['DigitalOcean', 'https://www.digitalocean.com/community/tutorials/feed'],
  ['Smashing Magazine', 'https://www.smashingmagazine.com/feed/'],
  ['CSS-Tricks', 'https://css-tricks.com/feed/'],
  ['LogRocket', 'https://blog.logrocket.com/feed/'],
  ['Baeldung', 'https://www.baeldung.com/feed'],
  ['KDnuggets', 'https://www.kdnuggets.com/feed'],
  ['Machine Learning Mastery', 'https://machinelearningmastery.com/feed/'],
].map(([name, url]) => ({ name, url }));

// freeCodeCamp publishes one feed per tag.
const fccFeed = (tag) => ({ name: 'freeCodeCamp', url: `https://www.freecodecamp.org/news/tag/${encodeURIComponent(tag)}/rss.xml` });

module.exports = { YOUTUBE_CHANNELS, SITE_FEEDS, fccFeed };

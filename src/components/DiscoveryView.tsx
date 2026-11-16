import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, MapPin, Search } from 'lucide-react';
import { formatEventDate, formatINR, getRemainingTickets, getStartingPrice } from '../lib/format';
import { EVENT_CATEGORIES, HERO_BANNER_URL } from '../types/evently';
import type { EventItem } from '../types/evently';

interface DiscoveryViewProps {
  events: EventItem[];
  loading: boolean;
  onSelectEvent: (event: EventItem) => void;
  onExploreClick: () => void;
}

export function DiscoveryView({ events, loading, onSelectEvent, onExploreClick }: DiscoveryViewProps) {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [dateFilter, setDateFilter] = useState<'all' | 'upcoming' | 'this-month'>('all');
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  // Debounce search input for smooth filtering performance
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim().toLowerCase());
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const filteredEvents = useMemo(() => {
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    return events.filter((evt) => {
      if (selectedCategory !== 'All' && evt.category !== selectedCategory) return false;
      if (debouncedQuery) {
        const haystack = `${evt.title} ${evt.venue} ${evt.category} ${evt.organizerName}`.toLowerCase();
        if (!haystack.includes(debouncedQuery)) return false;
      }
      if (dateFilter !== 'all') {
        const parsed = new Date(evt.date);
        if (!Number.isNaN(parsed.getTime())) {
          if (dateFilter === 'upcoming' && parsed < now) return false;
          if (dateFilter === 'this-month' && (parsed.getMonth() !== currentMonth || parsed.getFullYear() !== currentYear)) {
            return false;
          }
        }
      }
      return true;
    });
  }, [events, selectedCategory, debouncedQuery, dateFilter]);

  return (
    <div>
      {/* CRED Dark Prestige Hero Stage */}
      <section className="relative min-h-[72vh] flex items-end border-b border-white/15 overflow-hidden bg-black">
        <img
          src={HERO_BANNER_URL}
          alt="Minimalist architectural auditorium stage"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/65 to-black/30" />

        <div className="relative z-10 mx-auto w-full max-w-7xl px-6 py-20 lg:py-28">
          <p className="text-xs font-semibold tracking-[0.2em] text-white/65 uppercase">
            Curated Experiences · Cryptographic Access
          </p>
          <h1 className="font-display mt-5 max-w-3xl text-5xl sm:text-6xl lg:text-7xl font-bold leading-[0.95] tracking-tight text-white">
            Reserved for the moments worth showing up to.
          </h1>
          <p className="mt-6 max-w-xl text-base sm:text-lg leading-relaxed text-white/75">
            Discover invitation-grade summits, acoustic sanctuaries, and contemporary galas with multi-tier seating and instant QR verification.
          </p>
          <div className="mt-10">
            <button
              type="button"
              onClick={onExploreClick}
              className="inline-flex items-center gap-3 border border-white bg-black px-8 py-5 text-sm font-semibold tracking-wider text-white uppercase transition-colors duration-150 hover:bg-[#111111] cursor-pointer"
            >
              Browse Active Events
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Event Discovery & Filtering Feed */}
      <section id="events-feed" className="mx-auto max-w-7xl px-6 py-16">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between border-b border-white/15 pb-8">
          <div>
            <p className="text-xs font-semibold tracking-[0.2em] text-white/55 uppercase">Live Calendar</p>
            <h2 className="font-display mt-2 text-3xl sm:text-4xl font-bold text-white">
              Active &amp; Upcoming Events
            </h2>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
            <div className="relative min-w-[260px]">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/45" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search title, venue, organizer"
                aria-label="Search events"
                className="w-full border border-white/25 bg-black py-3 pl-10 pr-4 text-sm text-white placeholder:text-white/40 focus:border-white focus:outline-none"
              />
            </div>

            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value as 'all' | 'upcoming' | 'this-month')}
              aria-label="Filter by date"
              className="border border-white/25 bg-black px-4 py-3 text-sm text-white focus:border-white focus:outline-none cursor-pointer"
            >
              <option value="all">All Dates</option>
              <option value="upcoming">Upcoming</option>
              <option value="this-month">This Month</option>
            </select>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="mt-6 flex items-center gap-2 overflow-x-auto pb-2" role="tablist" aria-label="Event categories">
          {EVENT_CATEGORIES.map((category) => {
            const active = selectedCategory === category;
            return (
              <button
                key={category}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCategory(category)}
                className={`px-4 py-2 text-xs font-semibold tracking-wider uppercase transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer border ${
                  active
                    ? 'border-white bg-white text-black'
                    : 'border-white/20 bg-black text-white/70 hover:border-white/50 hover:text-white'
                }`}
              >
                {category}
              </button>
            );
          })}
        </div>

        {/* Loading Skeleton */}
        {loading && (
          <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div key={n} className="border border-[#374151] bg-black rounded-md p-4 animate-pulse">
                <div className="aspect-video w-full bg-[#111111]" />
                <div className="mt-4 h-4 w-2/3 bg-[#111111]" />
                <div className="mt-3 h-3 w-1/2 bg-[#111111]" />
              </div>
            ))}
          </div>
        )}

        {/* Empty State */}
        {!loading && filteredEvents.length === 0 && (
          <div className="mt-12 border border-white/20 bg-[#111111] p-12 text-center rounded-md">
            <p className="font-display text-2xl font-bold text-white">No matching events published yet</p>
            <p className="mt-2 text-sm text-white/65 max-w-md mx-auto">
              {events.length === 0
                ? 'Organizers can register and publish the first curated event from the Organizer Studio.'
                : 'Adjust your keyword search or category filter to inspect other available listings.'}
            </p>
          </div>
        )}

        {/* Event Cards Grid */}
        {!loading && filteredEvents.length > 0 && (
          <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredEvents.map((event) => {
              const startingPrice = getStartingPrice(event);
              const remaining = getRemainingTickets(event);
              const imageFailed = brokenImages[event.id];

              return (
                <article
                  key={event.id}
                  onClick={() => onSelectEvent(event)}
                  className="group flex flex-col justify-between border border-[#374151] bg-black rounded-md p-4 transition-colors duration-150 hover:border-white/50 hover:bg-[#111111] cursor-pointer"
                >
                  <div>
                    <div className="relative aspect-video w-full overflow-hidden bg-[#111111] border border-white/10">
                      {!imageFailed && event.bannerImage ? (
                        <img
                          src={event.bannerImage}
                          alt={event.title}
                          referrerPolicy="no-referrer"
                          onError={() => setBrokenImages((prev) => ({ ...prev, [event.id]: true }))}
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#111111] to-black p-4 text-center">
                          <span className="font-display text-lg text-white/60">{event.title}</span>
                        </div>
                      )}
                    </div>

                    {/* Zero-pill metadata separator */}
                    <div className="mt-4 flex items-center gap-2 text-xs text-white/60">
                      <span>{event.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatEventDate(event.date)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{event.time}</span>
                    </div>

                    <h3 className="font-display mt-2 text-2xl font-bold text-white leading-snug">
                      {event.title}
                    </h3>

                    <p className="mt-2 flex items-center gap-1.5 text-xs text-white/65 truncate">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-white/50" />
                      <span className="truncate">{event.venue}</span>
                    </p>
                  </div>

                  <div className="mt-6 flex items-center justify-between border-t border-white/15 pt-4">
                    <div>
                      <p className="text-[11px] uppercase tracking-wider text-white/50">From</p>
                      <p className="font-mono text-base font-semibold text-white tabular-nums">
                        {formatINR(startingPrice)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[11px] uppercase tracking-wider text-white/50">Availability</p>
                      <p className="font-mono text-xs text-white/85 tabular-nums">
                        {remaining > 0 ? `${remaining} left` : 'Sold Out'}
                      </p>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

import { InvestorDiscoveryBanner } from '../networking/EventInvestorShowcase';
import { compareAgendaSessions } from '../../utils/agendaDates';
import { eventPublicPath } from '../../utils/eventLinks';
import { useEventRouteParams } from '../navigation/EventPublicRoute';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Lock, Globe, Calendar } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { supabase } from '../../lib/supabase';
import HeroBlock from '../design-studio/blocks/HeroBlock';
import AboutBlock from '../design-studio/blocks/AboutBlock';
import EventDetailsBlock from '../design-studio/blocks/EventDetailsBlock';
import SpeakersBlock from '../design-studio/blocks/SpeakersBlock';
import AgendaBlock from '../design-studio/blocks/AgendaBlock';
import TicketsBlock from '../design-studio/blocks/TicketsBlock';
import SponsorsBlock from '../design-studio/blocks/SponsorsBlock';
import SponsorPackagesBlock from '../design-studio/blocks/SponsorPackagesBlock';
import NetworkingBlock from '../design-studio/blocks/NetworkingBlock';
import AttendeesBlock from '../design-studio/blocks/AttendeesBlock';
import ExhibitorsBlock from '../design-studio/blocks/ExhibitorsBlock';
import CountdownBlock from '../design-studio/blocks/CountdownBlock';
import FooterBlock from '../design-studio/blocks/FooterBlock';
import LandingPageNavbar from './LandingPageNavbar';
import { useAuth } from '../../contexts/AuthContext';
import SEOHead from '../SEOHead';
import { generateEventJsonLd, generateBreadcrumbJsonLd, truncateDescription, canonicalUrl } from '../../utils/seo';
import { toast } from 'sonner';
import { getWorkshopLimit, isSessionOpen } from '../../utils/sessionBooking';
import { replaceWorkshopBooking } from '../../lib/sessionBookings';

interface EventRecord {
  seo_slug?: string | null;
  id: string;
  name?: string;
  tagline?: string;
  description?: string;
  event_type?: string;
  event_status?: string;
  event_format?: string;
  start_date?: string;
  end_date?: string;
  timezone?: string;
  location_address?: string;
  capacity_limit?: number;
  workshop_selection_limit?: number | null;
  branding_settings?: any;
  access_code?: string | null;
}

interface DesignStudioSettings {
  activeBlocks: any[];
  brandColor: string;
  buttonRadius: number;
  logoUrl?: string;
}

interface SpeakerCard {
  id?: string;
  name: string;
  title?: string;
  company?: string;
  avatarUrl?: string;
  type?: string;
}

interface AgendaSession {
  id: string;
  type?: string;
  registration_open?: boolean;
  status?: string;
  day: number;
  time: string;
  duration: string;
  title: string;
  speaker?: string;
  location?: string;
  tags?: string[];
}

interface AgendaDay {
  day: number;
  label: string;
}

interface TicketCard {
  name: string;
  price: string;
  popular: boolean;
  features: string[];
}

const DEFAULT_DESIGN: DesignStudioSettings = {
  activeBlocks: [],
  brandColor: '#635BFF',
  buttonRadius: 12
};

const formatDate = (value?: string) => {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString();
};

const formatTime = (value?: string) => {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const formatDuration = (start?: string, end?: string) => {
  if (!start || !end) return 'Session';
  const startTime = new Date(start);
  const endTime = new Date(end);
  if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime())) return 'Session';
  const minutes = Math.max(0, Math.round((endTime.getTime() - startTime.getTime()) / 60000));
  if (!minutes) return 'Session';
  return `${minutes} minutes`;
};

const priceFormatters = new Map<string, Intl.NumberFormat>();
const formatPrice = (price?: number, currency?: string) => {
  if (typeof price !== 'number') return 'Free';
  const safeCurrency = currency || 'USD';
  try {
    let formatter = priceFormatters.get(safeCurrency);
    if (!formatter) {
      formatter = new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: safeCurrency,
        maximumFractionDigits: 0
      });
      priceFormatters.set(safeCurrency, formatter);
    }
    return formatter.format(price);
  } catch {
    return `${price} ${safeCurrency}`;
  }
};

export default function DesignStudioLanding({ onRegisterRequest }: { onRegisterRequest?: () => void }) {
  const { eventId } = useEventRouteParams();
  const navigate = useNavigate();
  const { user, profile, isLoading: isLoadingAuth } = useAuth();
  const { t } = useI18n();
  const [isLoading, setIsLoading] = useState(true);
  const [showAccessCodeModal, setShowAccessCodeModal] = useState(false);
  const [enteredCode, setEnteredCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [event, setEvent] = useState<EventRecord | null>(null);
  const [isRegistered, setIsRegistered] = useState(false);
  const [design, setDesign] = useState<DesignStudioSettings>(DEFAULT_DESIGN);
  const [speakers, setSpeakers] = useState<SpeakerCard[]>([]);
  const [sessions, setSessions] = useState<AgendaSession[]>([]);
  const [days, setDays] = useState<AgendaDay[]>([]);
  const [tickets, setTickets] = useState<TicketCard[]>([]);
  const [sponsors, setSponsors] = useState<any[]>([]);
  const [sponsorPackages, setSponsorPackages] = useState<any[]>([]);
  const [exhibitors, setExhibitors] = useState<any[]>([]);
  const [attendeesCount, setAttendeesCount] = useState(0);
  const [attendeesList, setAttendeesList] = useState<{ id: string; name: string; company?: string; avatar?: string }[]>([]);
  const [selectedSessionIds, setSelectedSessionIds] = useState<Set<string>>(new Set());
  const [isBookingSession, setIsBookingSession] = useState(false);
  const bookingLock = useRef(false);
  const [attendeeId, setAttendeeId] = useState<string | null>(null);

  const handleRegister = () => {
    if (!eventId) return;
    if (event?.access_code) {
      setShowAccessCodeModal(true);
      setEnteredCode('');
      setCodeError('');
    } else {
      navigate(`/event/${eventId}/register`);
    }
  };


  const handleAccessCodeSubmit = () => {
    if (enteredCode.toUpperCase() === (event?.access_code || '').toUpperCase()) {
      setShowAccessCodeModal(false);
      navigate(`/event/${eventId}/register`, { state: { accessCodeVerified: true } });
    } else {
      setCodeError(t('event.invalidAccessCode', { defaultValue: 'Invalid access code' }));
    }
  };

  const handleNavigate = (section: string) => {
    if (section === 'landing') {
      navigate(eventPublicPath(event || { id: eventId! }));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    navigate(eventPublicPath(event || { id: eventId! }, section));
  };

  const handleToggleSession = async (sessionId: string) => {
    if (bookingLock.current) return;
    if (!user || !attendeeId) {
      navigate(`/event/${eventId}/register`);
      return;
    }

    const isSelected = selectedSessionIds.has(sessionId);
    const newSelected = new Set(selectedSessionIds);

    if (!isSelected) {
      const session = sessions.find(s => s.id === sessionId);
      if (!session || !isSessionOpen(session)) {
        toast.error(t('agendaBooking.sessionUnavailable'));
        return;
      }
      const limit = getWorkshopLimit(event?.workshop_selection_limit);
      if (session.type === 'workshop' && limit !== null && sessions.filter(s => s.type === 'workshop' && selectedSessionIds.has(s.id)).length >= limit) {
        toast.error(t(limit === 1 ? 'agendaBooking.workshopLimitReachedSingle' : 'agendaBooking.workshopLimitReached', { count: limit }));
        return;
      }
    }

    try {
      bookingLock.current = true;
      setIsBookingSession(true);
      if (isSelected) {
        newSelected.delete(sessionId);
        const { error } = await supabase
          .from('event_attendee_sessions')
          .delete()
          .eq('attendee_id', attendeeId)
          .eq('session_id', sessionId);
        if (error) throw error;
      } else {
        newSelected.add(sessionId);
        const { error } = await supabase
          .from('event_attendee_sessions')
          .insert({
            attendee_id: attendeeId,
            session_id: sessionId
          });
        if (error) throw error;
      }
      setSelectedSessionIds(newSelected);
    } catch (err) {
      console.error('Failed to toggle session:', err);
      toast.error(t('agendaBooking.bookingRejected'));
    } finally {
      bookingLock.current = false;
      setIsBookingSession(false);
    }
  };

  const handleReplaceWorkshop = async (sessionId: string): Promise<boolean> => {
    if (bookingLock.current || !attendeeId) return false;
    const current = sessions.filter(s => s.type === 'workshop' && selectedSessionIds.has(s.id));
    const target = sessions.find(s => s.id === sessionId);
    if (current.length !== 1 || !target || target.type !== 'workshop' || !isSessionOpen(target)) return false;
    bookingLock.current = true;
    setIsBookingSession(true);
    try {
      await replaceWorkshopBooking(attendeeId, current[0].id, sessionId);
      setSelectedSessionIds(previous => {
        const next = new Set(previous);
        next.delete(current[0].id);
        next.add(sessionId);
        return next;
      });
      toast.success(t('agendaBooking.workshopChanged'));
      return true;
    } catch {
      toast.error(t('agendaBooking.replaceFailed'));
      return false;
    } finally {
      bookingLock.current = false;
      setIsBookingSession(false);
    }
  };

  // 1. Public Data Fetch (Runs once)
  useEffect(() => {
    if (!eventId) {
      setIsLoading(false);
      return;
    }

    const loadPublic = async () => {
      setIsLoading(true);
      try {
        const params = new URLSearchParams(window.location.search);
        const accessToken = params.get('access_token');
        const refreshToken = params.get('refresh_token');
        if (accessToken && refreshToken) {
          await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
          params.delete('access_token');
          params.delete('refresh_token');
          const nextSearch = params.toString();
          const nextUrl = nextSearch ? `${window.location.pathname}?${nextSearch}` : window.location.pathname;
          window.history.replaceState({}, '', nextUrl);
        }

        const { data: eventData, error: eventError } = await supabase
          .from('events')
          .select('*')
          .eq('id', eventId)
          .maybeSingle();
        if (eventError && eventError.code !== 'PGRST116') throw eventError;

        setEvent(eventData);
        if (eventData?.sponsorship_settings) {
          setSponsorPackages(eventData.sponsorship_settings);
        }

        const designSettings = eventData?.branding_settings?.design_studio;
        if (designSettings) {
          setDesign({
            activeBlocks: Array.isArray(designSettings.activeBlocks) ? designSettings.activeBlocks : [],
            brandColor: designSettings.brandColor || DEFAULT_DESIGN.brandColor,
            buttonRadius: Number.isFinite(designSettings.buttonRadius) ? designSettings.buttonRadius : DEFAULT_DESIGN.buttonRadius,
            logoUrl: designSettings.logoUrl
          });
        } else {
          setDesign(DEFAULT_DESIGN);
        }

        const [speakerRes, sessionRes, ticketRes, sponsorRes, exhibitorRes, attendeeRes] = await Promise.all([
          supabase.from('event_speakers').select('*').eq('event_id', eventId).order('full_name', { ascending: true }),
          supabase.from('event_sessions').select('*').eq('event_id', eventId).order('starts_at', { ascending: true }),
          supabase.from('event_tickets').select('*').eq('event_id', eventId),
          supabase.from('event_sponsors').select('*').eq('event_id', eventId).order('sort_order', { ascending: true }),
          supabase.rpc('list_public_event_exhibitors', { p_event_id: eventId }),
          supabase.from('event_attendees').select('*').eq('event_id', eventId)
        ]);

        if (exhibitorRes.data) {
          setExhibitors(exhibitorRes.data.map((e: any) => ({
            id: e.id,
            name: e.company_name,
            logo: e.logo_url,
            boothNumber: e.booth_number || e.booth_location,
            category: e.sector,
            website: e.website_url
          })));
        }

        // Filter attendees to only those with profile images and enrich with profile avatar
        if (attendeeRes.data) {
          const attendeesRaw = attendeeRes.data as any[];
          setAttendeesCount(attendeesRaw.length);

          // Fetch profile avatars for attendees that have a profile_id
          const profileIds = attendeesRaw.map((a: any) => a.profile_id).filter(Boolean);
          let profileAvatars: Record<string, string> = {};
          if (profileIds.length > 0) {
            const { data: profiles } = await supabase
              .from('profiles')
              .select('id, avatar_url')
              .in('id', profileIds);
            if (profiles) {
              profileAvatars = Object.fromEntries(profiles.map((p: any) => [p.id, p.avatar_url]));
            }
          }

          // Build attendee list — only include those with a profile image
          const withImages = attendeesRaw
            .map((a: any) => {
              const avatar = a.photo_url || a.avatar_url || (a.profile_id && profileAvatars[a.profile_id]) || '';
              return { id: a.id, name: a.name || 'Attendee', company: a.company, avatar };
            })
            .filter((a) => a.avatar && a.avatar.length > 0);

          setAttendeesList(withImages);
        }

        if (speakerRes.error) console.warn('Failed to load speakers:', speakerRes.error);
        
        const speakerRows = speakerRes.data || [];
        const mappedSpeakers = speakerRows.map((row: any) => ({
          id: row.id,
          name: row.full_name || row.name || 'Speaker',
          title: row.title || '',
          company: row.company || '',
          avatarUrl: row.avatar_url || row.photo_url || '',
          type: row.type || ''
        }));
        setSpeakers(mappedSpeakers);

        if (sponsorRes.data) {
          setSponsors(sponsorRes.data.map((s: any) => ({
            id: s.id,
            name: s.name,
            logo: s.logo_url,
            website: s.website_url,
            tier: s.tier
          })));
        }

        const sessionRows = [...(sessionRes.data || [])].sort(compareAgendaSessions);
        
        // 1. Calculate unique dates chronologically
        const sortedUniqueDates = Array.from(new Set(
          sessionRows
            .filter((s: any) => s.starts_at)
            .map((s: any) => new Date(s.starts_at).toDateString())
        )).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());

        // 2. Map sessions with correctly calculated day index
        const mappedSessions: AgendaSession[] = sessionRows.map((row: any) => {
          const dateStr = row.starts_at ? new Date(row.starts_at).toDateString() : null;
          const dayIndex = dateStr ? sortedUniqueDates.indexOf(dateStr) + 1 : 1;
          
          const tags = [];
          if (row.track) tags.push(row.track);
          if (row.status) tags.push(row.status);

          // Map speaker details
          const sessionSpeakers = (row.speaker_ids || []).map((sid: string) => {
            return mappedSpeakers.find(s => s.id === sid);
          }).filter(Boolean);

          return {
            id: row.id,
            type: row.type,
            registration_open: row.registration_open !== false,
            status: row.status,
            day: dayIndex,
            time: formatTime(row.starts_at),
            duration: formatDuration(row.starts_at, row.ends_at),
            title: row.title || 'Session',
            description: row.description || '',
            speaker: row.speaker_name || row.speaker || (sessionSpeakers[0]?.name) || 'TBD',
            speaker_details: sessionSpeakers,
            location: row.location || eventData?.location_address || 'TBD',
            tags
          };
        });
        setSessions(mappedSessions);

        // 3. Generate Day Labels
        const calculatedDays: AgendaDay[] = sortedUniqueDates.map((dateStr, index) => {
          const dayNum = index + 1;
          const dateLabel = formatDate(dateStr);
          return {
            day: dayNum,
            label: `Day ${dayNum}${dateLabel ? ` - ${dateLabel}` : ''}`
          };
        });

        if (calculatedDays.length === 0) {
          calculatedDays.push({ day: 1, label: 'Day 1' });
        }
        setDays(calculatedDays);

        const ticketRows = ticketRes.data || [];
        const mappedTickets: TicketCard[] = ticketRows.map((row: any) => ({
          name: row.name || 'General Admission',
          price: formatPrice(row.price, row.currency),
          popular: !!row.is_vip,
          features: Array.isArray(row.includes) && row.includes.length > 0
            ? row.includes
            : row.description
              ? [row.description]
              : []
        }));

        if (mappedTickets.length > 0 && !mappedTickets.some((ticket) => ticket.popular)) {
          let highest = 0;
          let highestIndex = 0;
          mappedTickets.forEach((ticket, index) => {
            const match = ticket.price.match(/[\d,.]+/);
            const value = match ? Number(match[0].replace(/,/g, '')) : 0;
            if (value >= highest) {
              highest = value;
              highestIndex = index;
            }
          });
          mappedTickets[highestIndex] = {
            ...mappedTickets[highestIndex],
            popular: true
          };
        }
        setTickets(mappedTickets);
      } catch (error) {
        console.error('Failed to load landing data:', error);
        setEvent(null);
      } finally {
        setIsLoading(false);
      }
    };

    loadPublic();
  }, [eventId]);

  // 2. Private Data Fetch (Runs when Auth is ready)
  useEffect(() => {
    if (!eventId || isLoadingAuth) return;

    const loadPrivate = async () => {
      if (!user) {
        setIsRegistered(false);
        setAttendeeId(null);
        setSelectedSessionIds(new Set());
        return;
      }
      try {
        const { data: regData } = await supabase
          .from('event_attendees')
          .select('id')
          .eq('event_id', eventId)
          .eq('profile_id', user.id)
          .maybeSingle();
        
        setIsRegistered(!!regData);
        if (regData) {
          setAttendeeId(regData.id);
          // Fetch selected sessions
          const { data: sessionData } = await supabase
            .from('event_attendee_sessions')
            .select('session_id')
            .eq('attendee_id', regData.id);
          
          if (sessionData) {
            setSelectedSessionIds(new Set(sessionData.map(s => s.session_id)));
          }
        }
      } catch (e) {
        console.error('Failed to check registration:', e);
      }
    };
    loadPrivate();
  }, [eventId, user, isLoadingAuth]);

  const orderedBlocks = useMemo(() => {
    const blocks = Array.isArray(design.activeBlocks) ? design.activeBlocks : [];
    return [...blocks].sort((a, b) => {
      const aPos = Number.isFinite(a?.position) ? a.position : 0;
      const bPos = Number.isFinite(b?.position) ? b.position : 0;
      return aPos - bPos;
    });
  }, [design.activeBlocks]);

  const showInvestors = event?.branding_settings?.navigation?.showInvestors !== false;

  const renderBlock = (block: any) => {
    if (!block?.isVisible) return null;
    const blockType = block.blockId || block.type;
    const sharedProps = {
      showEditControls: false,
      brandColor: design.brandColor,
      buttonRadius: design.buttonRadius,
      logoUrl: design.logoUrl
    };

    switch (blockType) {
      case 'hero':
        return (
          <div key={block.id} style={{ position: 'relative' }}>
            <HeroBlock {...sharedProps} event={event || undefined} onRegister={handleRegister} isRegistered={isRegistered} settings={block.settings} />
            {event?.access_code && (
              <div style={{ position: 'absolute', top: '1rem', right: '1rem', zIndex: 10 }}>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium"
                  style={{ backgroundColor: 'rgba(245, 158, 11, 0.15)', color: '#F59E0B' }}>
                  <Lock size={12} />
                  {t('event.private', { defaultValue: 'Private' })}
                </span>
              </div>
            )}
          </div>
        );
      case 'about':
        const aboutData = block.settings?.title 
          ? { 
              name: block.settings.title, 
              tagline: block.settings.subtitle, 
              description: block.settings.description,
              features: block.settings.features,
              image: block.settings.image
            } 
          : (event || undefined);
        return <AboutBlock key={block.id} {...sharedProps} event={aboutData} />;
      case 'event-details':
      case 'details':
        return <EventDetailsBlock key={block.id} {...sharedProps} event={event || undefined} />;
      case 'speakers':
        return <SpeakersBlock key={block.id} {...sharedProps} speakers={speakers} />;
      case 'agenda':
        // Enrich sessions with selection status
        const enrichedSessions = sessions.map(s => ({
          ...s,
          is_selected: selectedSessionIds.has(s.id)
        }));
        return (
          <AgendaBlock
            key={block.id}
            {...sharedProps}
            sessions={enrichedSessions}
            days={days}
            isRegistered={isRegistered}
            onToggleSession={handleToggleSession}
            onReplaceSession={handleReplaceWorkshop}
            bookingPending={isBookingSession}
            workshopLimit={getWorkshopLimit(event?.workshop_selection_limit)}
            showSpeakerTags={block.settings?.showSpeakerTags !== false}
          />
        );
      case 'tickets':
        return <TicketsBlock key={block.id} {...sharedProps} tickets={tickets} onRegister={handleRegister} />;
      case 'sponsors':
        return <SponsorsBlock key={block.id} {...sharedProps} sponsors={sponsors} packages={sponsorPackages} settings={block.settings} />;
      case 'sponsor-packages':
        if (sponsorPackages.length === 0) return null;
        return <SponsorPackagesBlock key={block.id} {...sharedProps} packages={sponsorPackages} settings={block.settings} onSelectPackage={(pkg) => navigate(`/event/${eventId}/sponsor-inquiry/${pkg.id || pkg.name}`)} />;
      case 'networking':
        return <NetworkingBlock key={block.id} {...sharedProps} settings={block.settings} onNavigate={() => navigate(`/event/${eventId}/attendees`)} />;
      case 'attendees':
        return <AttendeesBlock key={block.id} {...sharedProps} settings={block.settings} attendees={attendeesList} />;
      case 'exhibitors':
        return <ExhibitorsBlock key={block.id} {...sharedProps} exhibitors={exhibitors} settings={block.settings} />;
      case 'countdown':
        return <CountdownBlock key={block.id} {...sharedProps} targetDate={event?.start_date} settings={block.settings} />;
      case 'footer':
        return <FooterBlock key={block.id} {...sharedProps} event={event || undefined} settings={block.settings} />;
      default:
        return null;
    }
  };

  if (isLoading) {
    return (
      <div className="h-screen flex items-center justify-center bg-[#0B2641]">
        <Loader2 className="animate-spin text-[#0684F5]" size={40} />
      </div>
    );
  }

  if (!event) {
    return (
      <div className="h-screen flex items-center justify-center bg-[#0B2641] text-white">
        Event not found.
      </div>
    );
  }

  if (!orderedBlocks.length) {
    return (
      <div className="h-screen flex items-center justify-center bg-[#0B2641] text-white">
        This event does not have a published design yet.
      </div>
    );
  }

  return (
    <div style={{ backgroundColor: '#FFFFFF', minHeight: '100vh', position: 'relative' }}>
      {event && (
        <SEOHead
          title={`${event.name || 'Event'} | ${event.location_address || 'Eventra'}`}
          description={truncateDescription(event.description || event.tagline || `Join ${event.name} on Eventra`, 160)}
          ogImage={design.coverUrl || undefined}
          canonicalUrl={canonicalUrl(eventPublicPath(event))}
          keywords={`${event.name}, ${event.event_type || 'event'}, ${event.location_address || ''}`}
          jsonLd={[
            generateEventJsonLd({
              id: event.id,
              name: event.name,
              description: event.description,
              start_date: event.start_date,
              end_date: event.end_date,
              location_address: event.location_address,
              event_format: event.event_format,
              cover_image_url: design.coverUrl,
            }),
            generateBreadcrumbJsonLd([
              { name: 'Home', url: canonicalUrl('/') },
              { name: 'Events', url: canonicalUrl('/browse-events') },
              { name: event.name || 'Event' },
            ]),
          ]}
        />
      )}
      <LandingPageNavbar 
        activeSections={{
          investors: showInvestors,
          agenda: sessions.length > 0,
          speakers: speakers.length > 0,
          exhibitors: exhibitors.length > 0,
          attendees: attendeesCount > 0,
          sponsors: sponsors.length > 0,
          packages: sponsorPackages.length > 0 && orderedBlocks.some(block => block.isVisible && (block.blockId || block.type) === 'sponsor-packages'),
          tickets: tickets.length > 0
        }}
        brandColor={design.brandColor}
        logoUrl={design.logoUrl}
        largeLogo={event?.branding_settings?.navigation?.largeLogo === true}
        isRegistered={isRegistered}
        onNavigate={handleNavigate}
        onRegister={handleRegister}
      />
      {orderedBlocks.map((block, index) => {
        const blockType = block.blockId || block.type;
        return (
          <div id={blockType} key={block.id}>
            {renderBlock(block)}
            {index === 0 && event && showInvestors && <div className="investor-discovery-placement"><InvestorDiscoveryBanner event={event}/></div>}
          </div>
        );
      })}


      {/* Access Code Modal */}
      {showAccessCodeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm mx-4 rounded-2xl p-6" style={{ backgroundColor: '#0D243B', border: '1px solid rgba(255,255,255,0.1)' }}>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{ backgroundColor: 'rgba(245, 158, 11, 0.15)' }}>
                <Lock size={20} style={{ color: '#F59E0B' }} />
              </div>
              <div>
                <h3 className="text-white font-semibold">
                  {t('event.accessCodeModalTitle', { defaultValue: 'Private Event' })}
                </h3>
                <p className="text-xs" style={{ color: '#9CA3AF' }}>
                  {t('event.enterAccessCode', { defaultValue: 'Enter Access Code' })}
                </p>
              </div>
            </div>

            <input
              type="text"
              value={enteredCode}
              onChange={(e) => {
                setEnteredCode(e.target.value.toUpperCase());
                setCodeError('');
              }}
              onKeyDown={(e) => e.key === 'Enter' && handleAccessCodeSubmit()}
              placeholder="e.g. VIP2026"
              maxLength={10}
              autoFocus
              className="w-full h-11 px-4 rounded-lg border outline-none font-mono text-sm tracking-wider mb-2"
              style={{
                borderColor: codeError ? '#EF4444' : 'rgba(255,255,255,0.15)',
                backgroundColor: 'rgba(255,255,255,0.05)',
                color: 'white',
                textTransform: 'uppercase'
              }}
            />

            {codeError && (
              <p className="text-xs mb-3" style={{ color: '#EF4444' }}>{codeError}</p>
            )}

            <div className="flex gap-3 mt-4">
              <button
                onClick={() => setShowAccessCodeModal(false)}
                className="flex-1 h-10 rounded-lg border text-sm"
                style={{ borderColor: 'rgba(255,255,255,0.15)', color: '#9CA3AF' }}
              >
                {t('common.cancel', { defaultValue: 'Cancel' })}
              </button>
              <button
                onClick={handleAccessCodeSubmit}
                disabled={enteredCode.length < 4}
                className="flex-1 h-10 rounded-lg text-sm font-medium text-white transition-colors"
                style={{
                  backgroundColor: enteredCode.length >= 4 ? '#0684F5' : '#374151',
                  cursor: enteredCode.length >= 4 ? 'pointer' : 'not-allowed'
                }}
              >
                {t('event.submitCode', { defaultValue: 'Submit' })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

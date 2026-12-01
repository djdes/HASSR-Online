import { requireSuperRoot } from '@/lib/auth-helpers';
import SmsPanel from './sms-panel';
export default async function SmsPage(){await requireSuperRoot();return <SmsPanel/>;}

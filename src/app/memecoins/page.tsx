import {requireUser} from '@/lib/server-guards';
import MemecoinExplorer from './memecoin-explorer';
export const metadata={title:'Memecoins — Pulsepit'};
export default async function MemecoinsPage(){await requireUser();return <MemecoinExplorer/>;}

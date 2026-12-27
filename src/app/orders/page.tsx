import {requireUser} from '@/lib/server-guards';import OrdersClient from './orders-client';
export const metadata={title:'Limit & TWAP Orders — Pulsepit'};
export default async function OrdersPage(){await requireUser();return <OrdersClient/>;}

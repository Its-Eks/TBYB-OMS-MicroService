// trialWorkflows.ts
export type TrialWorkflowState = 
  | 'trial_order_created'
  // Fiber-specific states
  | 'trial_fno_provisioning'
  | 'trial_installation_pending'
  | 'trial_installation_scheduled'
  // Wireless-specific states
  | 'trial_device_shipping'
  | 'trial_device_delivered'
  | 'trial_self_install'
  // Common states
  | 'trial_active'
  | 'trial_engaged'
  | 'trial_expiring'
  | 'trial_converted'
  | 'trial_expired'
  | 'trial_cancelled';

export interface TrialWorkflowTransition {
  from: TrialWorkflowState;
  to: TrialWorkflowState;
  name: string;
  action?: 'send_email' | 'update_state' | 'disable_service';
  emailTemplate?: string;
  triggerDay?: number; // Days since trial start
}

export const trialWorkflowDefinition: {
  states: TrialWorkflowState[];
  transitions: TrialWorkflowTransition[];
} = {
  states: [
    'trial_order_created',
    'trial_fno_provisioning',
    'trial_installation_pending',
    'trial_installation_scheduled',
    'trial_device_shipping',
    'trial_device_delivered',
    'trial_self_install',
    'trial_active',
    'trial_engaged',
    'trial_expiring',
    'trial_converted',
    'trial_expired',
    'trial_cancelled'
  ],
  transitions: [
    // Fiber workflow
    { 
      from: 'trial_order_created', 
      to: 'trial_fno_provisioning', 
      name: 'submit_fno_application',
      action: 'send_email',
      emailTemplate: 'fiber_trial_order_created'
    },
    { 
      from: 'trial_fno_provisioning', 
      to: 'trial_installation_pending', 
      name: 'fno_approved',
      action: 'send_email',
      emailTemplate: 'fiber_trial_fno_provisioning'
    },
    { 
      from: 'trial_installation_pending', 
      to: 'trial_installation_scheduled', 
      name: 'schedule_installation',
      action: 'send_email',
      emailTemplate: 'fiber_trial_installation_scheduled'
    },
    { 
      from: 'trial_installation_scheduled', 
      to: 'trial_active', 
      name: 'activate_service',
      action: 'send_email',
      emailTemplate: 'trial_activated'
    },
    
    // Wireless workflow
    { 
      from: 'trial_order_created', 
      to: 'trial_device_shipping', 
      name: 'ship_device',
      action: 'send_email',
      emailTemplate: 'wireless_trial_order_created'
    },
    { 
      from: 'trial_device_shipping', 
      to: 'trial_device_delivered', 
      name: 'device_delivered',
      action: 'send_email',
      emailTemplate: 'wireless_trial_device_shipping'
    },
    { 
      from: 'trial_device_delivered', 
      to: 'trial_self_install', 
      name: 'start_self_install',
      action: 'send_email',
      emailTemplate: 'wireless_trial_device_delivered'
    },
    { 
      from: 'trial_self_install', 
      to: 'trial_active', 
      name: 'complete_self_install',
      action: 'send_email',
      emailTemplate: 'trial_activated'
    },
    
    // Common trial progression (automated by cron)
    { 
      from: 'trial_active', 
      to: 'trial_engaged', 
      name: 'mark_engaged',
      action: 'send_email',
      emailTemplate: 'trial_day7_checkin',
      triggerDay: 7
    },
    { 
      from: 'trial_engaged', 
      to: 'trial_expiring', 
      name: 'approaching_end',
      action: 'send_email',
      emailTemplate: 'trial_day21_decision',
      triggerDay: 21
    },
    
    // Conversion paths
    { from: 'trial_active', to: 'trial_converted', name: 'convert' },
    { from: 'trial_engaged', to: 'trial_converted', name: 'convert' },
    { from: 'trial_expiring', to: 'trial_converted', name: 'convert' },
    
    // Expiry paths
    { 
      from: 'trial_expiring', 
      to: 'trial_expired', 
      name: 'expire',
      action: 'disable_service'
    },
    
    // Cancellation (from any active state)
    { from: 'trial_active', to: 'trial_cancelled', name: 'cancel' },
    { from: 'trial_engaged', to: 'trial_cancelled', name: 'cancel' },
    { from: 'trial_expiring', to: 'trial_cancelled', name: 'cancel' },
  ]
};

export function getNextStates(current: TrialWorkflowState, serviceType?: string): TrialWorkflowState[] {
  console.log(`[MICROSERVICE WORKFLOW] getNextStates called with current: "${current}", serviceType: "${serviceType}"`);
  
  let transitions = trialWorkflowDefinition.transitions.filter(t => t.from === current);
  console.log(`[MICROSERVICE WORKFLOW] Found ${transitions.length} transitions for current state "${current}":`, transitions.map(t => `${t.from} -> ${t.to}`));
  
  // Filter by service type if provided
  if (serviceType) {
    const serviceTypeLower = serviceType.toLowerCase();
    console.log(`[MICROSERVICE WORKFLOW] Filtering for service type: "${serviceTypeLower}"`);
    
    if (serviceTypeLower === 'fiber') {
      // Only show fiber-specific transitions (FNO and installation related)
      transitions = transitions.filter(t => 
        t.from.includes('fno') || 
        t.from.includes('installation') ||
        t.to.includes('fno') || 
        t.to.includes('installation') ||
        // Include common states that apply to both
        t.from === 'trial_order_created' ||
        t.to === 'trial_active' ||
        t.to === 'trial_engaged' ||
        t.to === 'trial_converted' ||
        t.to === 'trial_cancelled'
      );
    } else if (serviceTypeLower === 'wireless') {
      // Only show wireless-specific transitions (device and self-install related)
      transitions = transitions.filter(t => 
        t.from.includes('device') || 
        t.from.includes('self_install') ||
        t.to.includes('device') || 
        t.to.includes('self_install') ||
        // Include common states that apply to both
        t.from === 'trial_order_created' ||
        t.to === 'trial_active' ||
        t.to === 'trial_engaged' ||
        t.to === 'trial_converted' ||
        t.to === 'trial_cancelled'
      );
    }
    console.log(`[MICROSERVICE WORKFLOW] After filtering for "${serviceTypeLower}": ${transitions.length} transitions:`, transitions.map(t => `${t.from} -> ${t.to}`));
  }
  
  const result = transitions.map(t => t.to);
  console.log(`[MICROSERVICE WORKFLOW] Final result:`, result);
  return result;
}

export function getTransition(from: TrialWorkflowState, to: TrialWorkflowState): TrialWorkflowTransition | null {
  return trialWorkflowDefinition.transitions.find(
    t => t.from === from && t.to === to
  ) || null;
}

export function getAutomatedTransitions(daysSinceStart: number): TrialWorkflowTransition[] {
  return trialWorkflowDefinition.transitions.filter(
    t => t.triggerDay === daysSinceStart
  );
}

export function canTransition(from: TrialWorkflowState, to: TrialWorkflowState): boolean {
  return trialWorkflowDefinition.transitions.some(
    t => t.from === from && t.to === to
  );
}

export function suggestNextState(current: TrialWorkflowState): TrialWorkflowState | null {
  const next = getNextStates(current);
  return next.length > 0 ? next[0] : null;
}

// Get email campaigns that should trigger at specific days
export const emailCampaignSchedule = [
  { day: 0, template: 'trial_order_created', state: 'trial_order_created' },
  { day: 0, template: 'trial_activated', state: 'trial_active' }, // On activation
  { day: 7, template: 'trial_day7_checkin', fromState: 'trial_active', toState: 'trial_engaged' },
  { day: 14, template: 'trial_day14_value', state: 'trial_engaged' },
  { day: 21, template: 'trial_day21_decision', fromState: 'trial_engaged', toState: 'trial_expiring' },
  { day: 28, template: 'trial_day28_final', state: 'trial_expiring' },
] as const;
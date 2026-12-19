// Read counters on demand. No event tap, process list or screen permissions.
#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <IOKit/ps/IOPowerSources.h>
#import <IOKit/ps/IOPSKeys.h>
#import <mach/mach.h>
#import <sys/sysctl.h>
#import <math.h>

typedef struct {
    uint32_t user, system, idle, nice;
    uint32_t cores, memory, away, heat, ac, economy, pressure;
} PowerCounters;

int riff_power_counters(PowerCounters *out) {
    @autoreleasepool {
        host_cpu_load_info_data_t cpu = {0};
        vm_statistics64_data_t vm = {0};
        mach_msg_type_number_t size = HOST_CPU_LOAD_INFO_COUNT;
        mach_port_t host = mach_host_self();
        kern_return_t a = host_statistics(host, HOST_CPU_LOAD_INFO, (host_info_t)&cpu, &size);
        size = HOST_VM_INFO64_COUNT;
        kern_return_t b = host_statistics64(host, HOST_VM_INFO64, (host_info64_t)&vm, &size);
        mach_port_deallocate(mach_task_self(), host);
        if (a != KERN_SUCCESS || b != KERN_SUCCESS) return 0;
        out->user = cpu.cpu_ticks[CPU_STATE_USER];
        out->system = cpu.cpu_ticks[CPU_STATE_SYSTEM];
        out->nice = cpu.cpu_ticks[CPU_STATE_NICE];
        out->idle = cpu.cpu_ticks[CPU_STATE_IDLE];
        // Memory headroom is a conservative estimate. Also gate on system pressure.
        uint64_t pages = (uint64_t)vm.free_count + vm.inactive_count;
        out->memory = (uint32_t)((pages * vm_kernel_page_size) >> 20);
        size_t bytes = sizeof(out->pressure);
        if (sysctlbyname("kern.memorystatus_vm_pressure_level", &out->pressure, &bytes, NULL, 0) != 0)
            out->pressure = 0;
        NSProcessInfo *info = NSProcessInfo.processInfo;
        out->cores = (uint32_t)info.activeProcessorCount;
        out->heat = (uint32_t)info.thermalState;
        out->economy = 1;
        if (@available(macOS 12.0, *)) out->economy = info.lowPowerModeEnabled;
        CFTypeRef state = IOPSCopyPowerSourcesInfo();
        if (state) {
            CFStringRef kind = IOPSGetProvidingPowerSourceType(state);
            out->ac = kind && CFEqual(kind, CFSTR(kIOPSACPowerValue));
            CFRelease(state);
        }
        double away = CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState,
                                                              kCGAnyInputEventType);
        out->away = isfinite(away) && away > 0 && away < 1e9 ? (uint32_t)away : 0;
        return 1;
    }
}

#pragma once
#include <psapi.h>
static void labHealth(unsigned n){
    if(n!=1 && (n-1)%60!=0)return;
    PROCESS_MEMORY_COUNTERS_EX m={0};
    m.cb=sizeof(m);
    HANDLE self=GetCurrentProcess();
    DWORD handles=0;
    if(!GetProcessMemoryInfo(self,(PROCESS_MEMORY_COUNTERS*)&m,sizeof(m))||
        !GetProcessHandleCount(self,&handles))return;
    printf("LAB_HEALTH %u %llu %llu %lu\n",n,(unsigned long long)m.WorkingSetSize,
           (unsigned long long)m.PrivateUsage,(unsigned long)handles);
}

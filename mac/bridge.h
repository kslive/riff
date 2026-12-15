#include <stdbool.h>
char *cove_update_native(const char *request,const char *storage);
char *cove_save_native(void);
bool cove_load_native(const char *json);
char *cove_call(const char *json);
void cove_release(char *result);

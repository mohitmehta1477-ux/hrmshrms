
-- Optional covering indexes for existing tables. Run off-peak.
SET @ihe_ddl = IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='leave_requests') AND NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='leave_requests' GROUP BY index_name HAVING index_name='ihe_leave_dates' OR GROUP_CONCAT(column_name ORDER BY seq_in_index) LIKE 'user_id,end_date,start_date%'), 'CREATE INDEX ihe_leave_dates ON leave_requests (user_id,end_date,start_date)', 'SELECT 1');
PREPARE ihe_stmt FROM @ihe_ddl;
EXECUTE ihe_stmt;
DEALLOCATE PREPARE ihe_stmt;
SET @ihe_ddl = IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='project_tasks') AND NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='project_tasks' GROUP BY index_name HAVING index_name='ihe_project_due' OR GROUP_CONCAT(column_name ORDER BY seq_in_index) LIKE 'assigned_to,due_date%'), 'CREATE INDEX ihe_project_due ON project_tasks (assigned_to,due_date)', 'SELECT 1');
PREPARE ihe_stmt FROM @ihe_ddl;
EXECUTE ihe_stmt;
DEALLOCATE PREPARE ihe_stmt;
SET @ihe_ddl = IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='hostinger_social_tasks') AND NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='hostinger_social_tasks' GROUP BY index_name HAVING index_name='ihe_social_due' OR GROUP_CONCAT(column_name ORDER BY seq_in_index) LIKE 'assignee_id,deadline%'), 'CREATE INDEX ihe_social_due ON hostinger_social_tasks (assignee_id,deadline)', 'SELECT 1');
PREPARE ihe_stmt FROM @ihe_ddl;
EXECUTE ihe_stmt;
DEALLOCATE PREPARE ihe_stmt;
SET @ihe_ddl = IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='attendance') AND NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='attendance' GROUP BY index_name HAVING index_name='ihe_month_date' OR GROUP_CONCAT(column_name ORDER BY seq_in_index) LIKE 'work_date,user_id%'), 'CREATE INDEX ihe_month_date ON attendance (work_date,user_id)', 'SELECT 1');
PREPARE ihe_stmt FROM @ihe_ddl;
EXECUTE ihe_stmt;
DEALLOCATE PREPARE ihe_stmt;

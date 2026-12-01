import { redirect } from 'next/navigation'

/** Home groups are managed on the People page. */
export default function HomeGroupsListRedirect() {
  redirect('/admin/people?tab=groups')
}
